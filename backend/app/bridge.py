"""JSON-lines interface to isolated Python environments, including WSL.

Keep importable without the web stack. All task data travels on stdin.
"""

import json
import os
import queue
import subprocess
import sys
from functools import lru_cache
from pathlib import Path
from threading import Thread

ROOT = Path(__file__).resolve().parents[2]
MARK = b"GAIT_EVENT "


@lru_cache
def runtime_config():
    if os.getenv("GAIT_RUNTIME_CONFIG") == "off":
        return {}
    path = ROOT / "outputs" / "agent-runtime.local.json"
    try:
        conf = (
            json.loads(path.read_text(encoding="utf-8-sig")) if path.is_file() else {}
        )
        if isinstance(conf, dict):
            return conf
    except (OSError, ValueError):
        pass
    return {"controller": None}


class Worker:
    def __init__(self, kind, **init):
        config = runtime_config()[kind]
        cmd = [config["python"], "-u", "-m", "backend.app.bridge", kind]
        if config.get("distribution"):
            cmd = ["wsl.exe", "--distribution", config["distribution"], "--exec", *cmd]
        env = {
            k: v
            for k, v in os.environ.items()
            if not k.upper().endswith(("_API_KEY", "_TOKEN", "_SECRET", "_PASSWORD"))
            and k
            not in (
                "GAIT_STUDIO_DATABASE_URL",
                "GAIT_DATABASE_URL",
                "WSLENV",
                "PYTHONPATH",
            )
        }
        self.process = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            cwd=ROOT,
            env=env,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        self.results = queue.Queue()
        Thread(target=self._read, daemon=True).start()
        try:
            self.send({**config, **init})
        except Exception:
            self.close()
            raise

    def _read(self):
        try:
            for raw in self.process.stdout:
                if raw.startswith(MARK):
                    self.results.put(json.loads(raw[len(MARK) :]))
        finally:
            self.results.put({"error": "worker_closed"})

    def send(self, data):
        self.process.stdin.write(
            json.dumps(data, ensure_ascii=True, allow_nan=False).encode() + b"\n"
        )
        self.process.stdin.flush()

    def receive(self, timeout=100):
        try:
            result = self.results.get(timeout=timeout)
        except queue.Empty:
            self.close()
            raise TimeoutError("worker timeout") from None
        if isinstance(result, dict) and "error" in result:
            raise RuntimeError(result["error"])
        return result

    def close(self):
        if self.process.poll() is None:
            try:
                self.send(None)
                self.process.wait(timeout=4)
            except (OSError, ValueError, subprocess.TimeoutExpired):
                self.process.terminate()
                self.process.wait(timeout=6)
        self.process.stdin.close()
        self.process.stdout.close()


class Channel:
    def __init__(self):
        self.stream = sys.stdout.buffer
        self.fd = sys.stdin.fileno()
        self.buffer = bytearray()
        sys.stdout = sys.stderr

    def send(self, data):
        self.stream.write(
            MARK + json.dumps(data, ensure_ascii=True, allow_nan=False).encode() + b"\n"
        )
        self.stream.flush()

    def recv(self):
        while b"\n" not in self.buffer:
            block = os.read(self.fd, 8192)
            if not block:
                return None
            self.buffer.extend(block)
        line, _, self.buffer = self.buffer.partition(b"\n")
        return json.loads(line)

    def poll(self, seconds):
        if b"\n" in self.buffer or os.name == "nt":
            return True
        import select

        return bool(select.select([self.fd], [], [], seconds)[0])

    def close(self):
        pass


def score(channel, config):
    # No network resolution, remote model code or download on first use.
    os.environ.update(
        HF_HUB_OFFLINE="1",
        TRANSFORMERS_OFFLINE="1",
        HF_HUB_DISABLE_TELEMETRY="1",
        HF_HUB_DISABLE_IMPLICIT_TOKEN="1",
        TOKENIZERS_PARALLELISM="false",
    )
    from .controller import Controller

    model = Controller(config["adapter"], config["model"])
    while channel.poll(240):
        packet = channel.recv()
        if packet is None:
            break
        channel.send(model.request(packet))


def main(channel, kind):
    config = channel.recv()
    if not config:
        raise ValueError("Missing configuration")
    if kind == "controller":
        return score(channel, config)
    if kind != "appworld":
        raise ValueError("Unsupported worker")
    os.environ.update(APPWORLD_ROOT=config["root"], GAIT_APPWORLD="1")
    from .world_tools import environments, read_instruction, worker

    tasks = environments(native_only=True)
    if config.get("discover"):
        channel.send({"instructions": {task: read_instruction(task) for task in tasks}})
    elif config["task"] in tasks:
        worker(channel, config["task"], config["key"])
    else:
        raise ValueError("unknown environment")


if __name__ == "__main__":
    pipe = Channel()
    try:
        main(pipe, sys.argv[1])
    except Exception as exc:  # noqa: BLE001 - fixed error types only
        pipe.send({"error": type(exc).__name__})
        raise SystemExit(1) from None
