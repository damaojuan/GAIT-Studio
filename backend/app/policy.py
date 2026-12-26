"""Translate interactive boundaries into constrained GAIT 7B decisions."""

import json
import math
import re
from collections import Counter
from threading import RLock

from .bridge import Worker, runtime_config
from .controller import ACTIONS, COMPRESS, CONTINUE, EXPAND, PAUSE


def safe_text(value, limit):
    text = str(value)
    text = re.sub(
        r"(?i)(?:eyJ[\w.-]{35,}|sk-[\w-]{12,}|(?:bearer|basic)\s+[\w.-]+)",
        "[redacted]",
        text,
    )
    text = re.sub(
        r"""(?i)(access[_-]?token|api[_-]?key|password|secret|authorization|cookie)(["'\s:=]+)[^\s,}]+""",
        r"\1\2[redacted]",
        text,
    )
    return text[:limit] + (" …[truncated]" if len(text) > limit else "")


ADVICE = {
    CONTINUE: "Continue with the next required action. Respect tool limits and approvals.",
    EXPAND: "Evidence is incomplete. Read the missing page or range before drawing conclusions. Do not repeat writes.",
    PAUSE: "Pause the current plan. Verify the target and correct the failed arguments before retrying. Do not repeat an identical failed action.",
    COMPRESS: "Conserve the remaining budget. Use verified results, finish essential work only and clearly state anything outstanding.",
}


def boundary(state, review, page, step, tokens):
    if state in ("failed", "unknown", "invalidated"):
        return "error"
    if review:
        return "pre_commit"
    if page:
        return "pagination"
    if step >= 8 or tokens >= 75000:
        return "budget"
    return None


def allowed(category, used):
    return {
        "pre_commit": (CONTINUE, PAUSE),
        "error": (CONTINUE, PAUSE),
        "pagination": (CONTINUE, EXPAND),
        "budget": (CONTINUE, COMPRESS) if used >= 65_000 else (CONTINUE,),
    }[category]


def make_state(t, row, category, result, state, page, step):
    tools = [
        e
        for e in t["events"]
        if e["type"] == "tool"
        and e.get("state") in ("valid", "failed", "invalidated", "unknown")
    ]
    counts = Counter(e["state"] for e in tools)
    writes = Counter(e["state"] for e in tools if e.get("side") == "write")
    if category != "pre_commit":
        counts[state] += 1
        if row["args"].get("approved"):
            writes[state] += 1
    instruction = next(e["text"] for e in reversed(t["events"]) if e["type"] == "user")
    name = safe_text(row["args"].get("api") or row["args"]["action"], 64)
    tokens = t.get("tokens", 0)
    return {
        "task_instruction": safe_text(instruction, 240),
        "phase": "before_code" if category == "pre_commit" else "after_code",
        "current_execution": {"depth": 1, "stage": "Tool", "latest_api": name},
        "ledger": {
            "four_state_counts": dict(counts),
            "writes": {
                k + "_writes": writes[k]
                for k in ("valid", "failed", "unknown", "invalidated")
            },
        },
        "current_breakpoint": {
            "reason": category,
            "state": "pending" if category == "pre_commit" else state,
            "parameters": safe_text(row["args"], 160),
            "loop": None,
            "partial_read": page,
        },
        "latest_observation": safe_text(result, 330),
        "proposed_or_latest_code": safe_text(
            json.dumps(row["args"], ensure_ascii=False), 180
        ),
        "budget": {
            "tokens_remaining": max(0, 150000 - tokens),
            "model_turns_remaining": max(0, 12 - step),
            "tokens_used": tokens,
            "model_turns_used": step,
        },
        "visible_code_plan": {"api_symbols": [name], "syntactic_loop_count": 0},
    }


def check_packet():
    # The diagnostic is stateless. No task or local data is read or modified.
    t = {
        "events": [
            {"type": "user", "text": "Verify the proposed report before saving it."}
        ]
    }
    row = {"args": {"action": "write", "path": "report.txt"}}
    return make_state(t, row, "pre_commit", "Awaiting approval", "valid", None, 1)


def failure_code(exc):
    if isinstance(exc, TimeoutError):
        return "timeout"
    if isinstance(exc, FileNotFoundError) or str(exc) in {
        "FileNotFoundError",
        "NotADirectoryError",
    }:
        return "missing"
    if str(exc) in {"IncompatibleAdapter", "JSONDecodeError"}:
        return "incompatible"
    if str(exc) in {"ImportError", "ModuleNotFoundError"}:
        return "dependencies"
    if str(exc) == "OutOfMemoryError":
        return "memory"
    if isinstance(exc, (TypeError, ValueError, KeyError)):
        return "invalid_output"
    return "worker"


class Policy:
    def __init__(self, enabled=True):
        config = runtime_config() if enabled else {}
        self.configured = "controller" in config
        self.worker = None
        self.lock = RLock()
        self.status = "configured" if self.configured else "unconfigured"
        self.issue = None
        if self.configured:
            settings = config["controller"]
            if (
                not isinstance(settings, dict)
                or not all(
                    isinstance(settings.get(k), str) and settings[k].strip()
                    for k in ("python", "adapter", "model")
                )
                or (
                    "distribution" in settings
                    and not isinstance(settings["distribution"], str)
                )
            ):
                self.status, self.issue = "fallback", "config"

    def snapshot(self):
        status = self.status
        worker = self.worker
        if status == "ready" and (worker is None or worker.process.poll() is not None):
            status = "idle"
        return {"status": status, "issue": self.issue}

    def predict(self, packet):
        if self.worker is None or self.worker.process.poll() is not None:
            self.close()
            self.worker = Worker("controller")
        self.worker.send(packet)
        return self.worker.receive(timeout=180)

    def decide(self, category, packet, *, rules_only=False):
        mask = allowed(category, packet["budget"]["tokens_used"])
        decision = {
            "category": category,
            "allowed": list(mask),
            "source": "rules",
            "scores": {},
            "action": {
                "pagination": EXPAND,
                "error": PAUSE,
                "pre_commit": PAUSE,
                "budget": mask[-1],
            }[category],
        }
        if not self.configured or rules_only:
            return decision
        with self.lock:
            if self.issue == "config":
                return {**decision, "source": "fallback", "issue": self.issue}
            self.status, self.issue = "loading", None
            try:
                result = self.predict(packet)
                scores = result["probabilities"]
                elapsed, tokens = result["latency_ms"], result["prompt_tokens"]
                if (
                    not isinstance(scores, dict)
                    or set(scores) != set(ACTIONS)
                    or not all(
                        type(s) in (float, int) and 0 <= s <= 1 for s in scores.values()
                    )
                    or not math.isclose(sum(scores.values()), 1, abs_tol=1e-5)
                    or type(elapsed) not in (float, int)
                    or not math.isfinite(elapsed)
                    or elapsed < 0
                    or type(tokens) is not int
                    or not 1 <= tokens <= 1280
                ):
                    raise ValueError("invalid scores")
                decision.update(
                    source="controller",
                    action=max(mask, key=scores.__getitem__),
                    raw_action=max(ACTIONS, key=scores.__getitem__),
                    scores=scores,
                    latency_ms=elapsed,
                    prompt_tokens=tokens,
                )
                self.status = "ready"
            except (
                KeyError,
                TypeError,
                OSError,
                ValueError,
                RuntimeError,
                OverflowError,
            ) as exc:
                self.close()
                self.status, self.issue = "fallback", failure_code(exc)
                decision.update(source="fallback", issue=self.issue)
        return decision

    def close(self):
        with self.lock:
            if self.worker:
                worker, self.worker = self.worker, None
                try:
                    worker.close()
                except (OSError, ValueError, RuntimeError):
                    pass
