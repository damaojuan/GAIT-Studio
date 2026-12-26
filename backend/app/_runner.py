"""Entrypoint for short computations in a fresh Monty worker with no host callbacks."""

import ast
import json
import os
import sys
from pathlib import Path

from pydantic_monty import CollectString, Monty, MontyRuntimeError, MontySyntaxError


def run(code, rows):
    # The host never executes this AST. The allowlist provides earlier, clearer feedback.
    tree = ast.parse(code)
    modules = {
        "math",
        "json",
        "re",
        "statistics",
        "decimal",
        "collections",
        "itertools",
        "datetime",
        "string",
        "functools",
    }
    for node in ast.walk(tree):
        if isinstance(node, ast.Import) and any(
            a.name not in modules for a in node.names
        ):
            return {"error": "This module is unavailable in isolated Python."}
        if isinstance(node, ast.ImportFrom) and (
            node.level or node.module not in modules
        ):
            return {"error": "This module is unavailable in isolated Python."}
        if isinstance(node, ast.Name) and node.id in {
            "open",
            "exec",
            "eval",
            "compile",
            "input",
            "breakpoint",
            "__import__",
        }:
            return {"error": "Host access and dynamic evaluation are disabled."}
    binary = Path(sys.executable).parent / ("monty.exe" if os.name == "nt" else "monty")
    if not binary.is_file():
        return {"error": "Install the Monty worker in the application environment."}
    limits = {
        "max_feed_duration_secs": 2.0,
        "max_turn_duration_secs": 2.0,
        "max_memory": 24 * 1024 * 1024,
        "max_recursion_depth": 120,
        "max_suspensions": 0,
        "max_total_sleep_secs": 0.0,
    }
    output = CollectString(max_bytes=16384)
    with (
        Monty(binary_path=str(binary), max_processes=1, request_timeout=5) as vm,
        vm.checkout(limits=limits, os_policy={"sleep": "zero"}) as session,
    ):
        value = session.feed_run(code, inputs={"rows": rows}, print_callback=output)
        result = output.output
        if value is not None:
            result += ("\n" if result and not result.endswith("\n") else "") + str(
                value
            )
        if len(result.encode()) > 16384:
            return {"error": "Python output exceeds 16 KiB."}
        return {"output": result.rstrip("\n"), "records": len(rows)}


if __name__ == "__main__":
    try:
        request = json.loads(sys.stdin.buffer.read())
        response = run(request["code"], request["rows"])
    except (MontySyntaxError, SyntaxError, MontyRuntimeError) as exc:
        response = {"error": str(exc).splitlines()[0][:220]}
    except Exception:  # noqa: BLE001 - never leak paths or raw worker exceptions across this boundary
        response = {
            "error": "Isolated Python stopped. Check supported syntax and limits."
        }
    sys.stdout.buffer.write(json.dumps(response, ensure_ascii=False).encode("utf-8"))
