"""Run from the repository root using the project's Python interpreter."""

import argparse
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "frontend"


def ready(url):
    try:
        with urllib.request.urlopen(url + "api/v1/health", timeout=1) as response:
            return json.load(response).get("service") == "gait-studio"
    except (OSError, ValueError):
        return False


def open_when_ready(url):
    for _ in range(50):
        if ready(url):
            webbrowser.open(url)
            return
        time.sleep(0.2)


def child_environment():
    """Keep model credentials in the API server, out of build tools and Ollama."""
    return {
        k: v
        for k, v in os.environ.items()
        if not k.endswith("_API_KEY")
        and k not in ("GAIT_DATABASE_URL", "GAIT_STUDIO_DATABASE_URL")
    }


def setup(rebuild):
    libs = (
        "docx",
        "pypdf",
        "defusedxml",
        "reportlab",
        "openpyxl",
        "playwright",
        "pydantic_monty",
        "fastapi",
        "sqlalchemy",
        "uvicorn",
        "httpx",
    )
    if rebuild or not all(importlib.util.find_spec(lib) for lib in libs):
        uv = shutil.which("uv")
        pip = (
            [uv, "pip", "install", "--python", sys.executable]
            if uv
            else [sys.executable, "-m", "pip", "install"]
        )
        subprocess.run(
            [*pip, "-r", "backend/requirements.txt"],
            cwd=ROOT,
            env=child_environment(),
            check=True,
        )
    if rebuild or not (WEB / "dist/index.html").exists():
        npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
        if not npm:
            raise SystemExit("Install Node.js 22.12+ with npm, then retry.")
        subprocess.run([npm, "ci"], cwd=WEB, env=child_environment(), check=True)
        subprocess.run(
            [npm, "run", "build"], cwd=WEB, env=child_environment(), check=True
        )


def local_model_service():
    """Start only the installed local Ollama server; never pull a model."""
    if os.getenv("GAIT_START_OLLAMA", "1") != "1":
        return None
    try:
        with urllib.request.urlopen("http://127.0.0.1:11434/api/tags", timeout=1):
            return None
    except OSError:
        pass
    exe = shutil.which("ollama")
    if not exe and os.name == "nt":
        import winreg

        try:
            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Uninstall",
            ) as apps:
                for i in range(winreg.QueryInfoKey(apps)[0]):
                    try:
                        with winreg.OpenKey(apps, winreg.EnumKey(apps, i)) as app:
                            if winreg.QueryValueEx(app, "DisplayName")[0] in {
                                "Ollama",
                                "Ollama (Portable)",
                            }:
                                exe = str(
                                    Path(winreg.QueryValueEx(app, "InstallLocation")[0])
                                    / "ollama.exe"
                                )
                                break
                    except OSError:
                        continue
        except OSError:
            return None
    if not exe or not Path(exe).is_file():
        return None
    env = child_environment()
    env.update(
        OLLAMA_HOST="127.0.0.1:11434", OLLAMA_NO_CLOUD="1", OLLAMA_KEEP_ALIVE="4m"
    )
    try:
        return subprocess.Popen(
            [exe, "serve"],
            env=env,
            cwd=Path(exe).parent,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except OSError:
        return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8775)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--rebuild", action="store_true")
    args = parser.parse_args()
    url = f"http://127.0.0.1:{args.port}/"
    if ready(url):
        if args.rebuild:
            raise SystemExit("Stop the running Studio before rebuilding.")
        print("GAIT Studio is already running at", url)
        if not args.no_browser:
            webbrowser.open(url)
        return
    setup(args.rebuild)
    import uvicorn

    if not args.no_browser:
        threading.Thread(target=open_when_ready, args=(url,), daemon=True).start()
    server = local_model_service()
    try:
        uvicorn.run("backend.app.main:app", host="127.0.0.1", port=args.port)
    finally:
        if server and server.poll() is None:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    main()
