"""Explicit local operations shared by the planner and the model-free tool palette."""

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from . import workflow
from ._browser import target
from .analysis_tools import csv_rows
from .documents import TABLES, clean_env
from .local_tools import digest, sensitive

DIRECT = "local-tools"
ACTIONS = ("python", "browse", "organize", "convert")
READ_ONLY = ("python", "browse")


class Tool(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    kind: Literal[
        "python",
        "browse",
        "organize",
        "convert",
        "aggregate",
        "reconcile",
        "search",
        "compare",
    ]
    lang: Literal["zh", "en"] = "zh"
    code: str = Field(default="", max_length=12000)
    url: str = Field(default="", max_length=1024)
    query: str = Field(default="", max_length=180)
    folder: str = Field(default="", max_length=150)
    move: bool = False
    format: Literal["docx", "pdf", "txt"] = "docx"
    op: Literal["count", "sum", "average", "min", "max"] = "count"
    group_by: str = Field(default="", max_length=180)
    column: str = Field(default="", max_length=180)
    key: str = Field(default="", max_length=180)


def standalone(message):
    """Allow requests for an isolated snippet or explicit URL without an input file."""
    import re

    return "https://" in message or bool(
        re.search(
            r"(?i)(?:run|execute|use|运行|执行|用|写).{0,16}python|python.{0,20}(?:运行|执行|算|run|execute)",
            message,
        )
    )


def validate_sheets(paths, sheets):
    for name, sheet in sheets.items():
        if (
            name not in paths
            or not name.lower().endswith(".xlsx")
            or not sheet
            or len(sheet) > 31
            or "\x00" in sheet
            or sensitive(sheet)
        ):
            raise ValueError("Select a worksheet for an attached Excel file.")


def direct(local, spec, paths):
    if sensitive(spec.model_dump_json()):
        raise ValueError("Excluded by privacy filter.")
    kind = spec.kind
    start = {"action": kind}
    actions = []
    if kind == "python":
        scripts = [p for p in paths if p.lower().endswith(".py")]
        tables = [p for p in paths if p.lower().endswith(TABLES)]
        if (
            len(paths) != len(scripts) + len(tables)
            or len(scripts) + bool(spec.code.strip()) != 1
            or len(tables) > 1
        ):
            raise ValueError(
                "Choose one Python script or snippet and at most one table."
            )
        actions = [
            {
                **start,
                "path": next(iter(scripts), ""),
                "code": spec.code,
                "input": next(iter(tables), ""),
            }
        ]
    elif kind == "browse":
        if len(paths) + bool(spec.url) != 1 or (
            paths and not paths[0].lower().endswith(".html")
        ):
            raise ValueError("Choose one HTML file or one public HTTPS address.")
        if spec.url:
            target(spec.url)
        actions = [
            {
                **start,
                "path": paths[0] if paths else "",
                "url": spec.url,
                "query": spec.query,
            }
        ]
    elif not paths:
        raise ValueError("Select a file first.")
    elif kind == "organize":
        folder = spec.folder.strip() or ("整理" if spec.lang == "zh" else "Organized")
        actions = [
            {**start, "path": p, "folder": folder, "move": spec.move} for p in paths
        ]
    elif kind == "convert":
        if len(paths) != 1:
            raise ValueError("Choose one document.")
        actions = [
            {
                **start,
                "path": paths[0],
                "format": spec.format,
                "folder": spec.folder.strip(),
            }
        ]
    else:
        step = {**start, "paths": paths}
        if kind == "aggregate":
            step.update(op=spec.op, group_by=spec.group_by, column=spec.column)
            if spec.op != "count" and not spec.column:
                raise ValueError("Choose a metric column.")
        if kind == "search":
            step["query"] = spec.query.strip()
        if kind == "reconcile":
            step.update(key=spec.key, column=spec.column)
        clean = workflow.validate_step(local, {"files": paths}, step)
        return {"lang": spec.lang, "kind": kind, "actions": [], "read": clean}
    return {"lang": spec.lang, "kind": kind, "actions": actions}


def initialize(user, paths, config, sheets):
    w = workflow.begin(user, paths)
    user["tool"] = config["kind"]
    user["operation_id"] = digest(
        json.dumps(config, sort_keys=True, ensure_ascii=False)
    )
    w.update(
        planned=True,
        direct=config,
        sheets=sheets,
        steps=[workflow.item(config["read"])] if "read" in config else [],
    )
    return w


def next_action(t):
    w = t["work"]
    config = w["direct"]
    actions = config["actions"]
    done = w.get("operations", [])
    if len(done) < len(actions):
        return actions[len(done)]
    zh = config["lang"] == "zh"
    kind = config["kind"]
    if kind == "organize":
        skipped = sum(item["skipped"] for item in done)
        count = len(done) - skipped
        answer = (
            f"已整理 {count} 个文件，跳过 {skipped} 个内容相同的文件。"
            if zh
            else f"Organized {count} files. Skipped {skipped} identical files."
        )
    elif kind == "convert":
        answer = ("已生成 " if zh else "Created ") + done[0]["path"]
    elif kind == "python":
        answer = (
            "已在隔离环境完成计算。" if zh else "Computation completed in isolation."
        )
    elif kind == "browse":
        detail = t["events"][done[0]["seq"] - 1]["native"]
        n = detail["matched"]
        answer = (
            f"已读取页面，找到 {n} 行匹配内容。"
            if zh
            else f"Read the page. Found {n} matching lines."
        )
    else:
        data = t["events"][w["steps"][-1]["seq"] - 1]["data"]
        if kind == "aggregate":
            answer = (
                f"共统计 {data['matched']} 条记录，结果为 {data['total']}。"
                if zh
                else f"Processed {data['matched']} rows. Result: {data['total']}."
            )
        elif kind == "search":
            count = len(data["rows"])
            answer = f"展示 {count} 条匹配结果。" if zh else f"Showing {count} matches."
        else:
            answer = (
                "已完成比对，差异见上方结果。"
                if zh
                else "Comparison complete. See the differences above."
            )
    return {"action": "answer", "answer": answer}


def worker(kind, payload):
    filename = {"python": "_runner.py", "browse": "_browser.py"}[kind]
    env = clean_env()
    if kind == "browse":
        env.update(
            {
                k: v
                for k, v in os.environ.items()
                if k.upper()
                in {
                    "PROGRAMFILES",
                    "PROGRAMFILES(X86)",
                    "LOCALAPPDATA",
                    "USERPROFILE",
                    "PROGRAMDATA",
                    "HOME",
                    "XDG_CACHE_HOME",
                    "PLAYWRIGHT_BROWSERS_PATH",
                    "APPDATA",
                }
            }
        )
    try:
        proc = subprocess.run(
            [
                sys.executable,
                "-I",
                "-B",
                "-X",
                "utf8",
                str(Path(__file__).with_name(filename)),
            ],
            env=env,
            input=json.dumps(payload, ensure_ascii=False).encode(),
            check=True,
            timeout=30 if kind == "browse" else 9,
            capture_output=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        result = json.loads(proc.stdout)
    except (subprocess.SubprocessError, OSError, ValueError):
        raise ValueError("Local worker unavailable or timed out.") from None
    if sensitive(json.dumps(result, ensure_ascii=False)):
        raise ValueError("Output excluded by privacy filter.")
    if result.get("error"):
        raise ValueError(result["error"])
    return result


def category(name, zh):
    suffix = Path(name).suffix.lower()
    if suffix in TABLES:
        return "表格" if zh else "Tables"
    if suffix in (".pdf", ".docx", ".txt", ".md"):
        return "文档" if zh else "Documents"
    if suffix in (".html", ".css"):
        return "网页" if zh else "Web"
    if suffix in (".json", ".toml", ".yaml", ".yml"):
        return "数据" if zh else "Data"
    return "代码" if zh else "Code"


def destination(local, folder, filename, version=None):
    prefix = folder + "/" if folder else ""
    base = Path(filename)
    for index in range(1, 101):
        name = prefix + (
            filename if index == 1 else f"{base.stem} ({index}){base.suffix}"
        )
        if len(name) > 380:
            raise ValueError("Destination path is too long.")
        path = local.path(name, creating=True)
        if not path.exists():
            return name, False
        if version and local.version(name) == version:
            return name, True
    raise ValueError("Choose a different destination.")


def operation_signature(work, action):
    # Only fields which affect execution count. Extra planner output cannot force a replay.
    kind = action["action"]
    fields = {
        "python": ("path", "input", "code"),
        "browse": ("url", "path", "query"),
        "convert": ("path", "format", "folder"),
        "organize": ("path", "folder", "move"),
    }[kind]
    signature = digest(
        json.dumps(
            [kind, *[action.get(key) or "" for key in fields]], ensure_ascii=False
        )
    )
    if any(x["signature"] == signature for x in work.get("operations", [])):
        raise ValueError("Operation already completed. Use the verified receipt.")
    return signature


def prepare(local, work, action, default_dir):
    kind = action["action"]
    if (
        not work
        or kind not in ACTIONS
        or sensitive(json.dumps(action, ensure_ascii=False))
    ):
        raise ValueError("Use the local tools with explicitly selected inputs.")
    spec = work.get("direct") or {}
    zh = spec.get("lang") == "zh" or (
        not spec and any("\u4e00" <= c <= "\u9fff" for c in work["goal"])
    )
    source = action.get("path", "")
    extra = action.get("input", "")
    if any(
        not isinstance(n, str) or (n and n not in work["files"])
        for n in (source, extra)
    ):
        raise ValueError("Only selected inputs are available.")
    if not spec and (action.get("move") or len(work.get("operations", [])) >= 8):
        raise ValueError("Moving requires explicit selection in Local tools.")
    versions = {}
    local.sheets = work.get("sheets", {})

    def snapshot(name):
        text, sha, _ = local.snapshot(name)
        versions[name] = sha
        return text

    signature = operation_signature(work, action)
    proposal = {"kind": kind, "versions": versions, "signature": signature}
    if kind == "python":
        if source and (not source.lower().endswith(".py") or action.get("code")):
            raise ValueError("Choose one .py script or one snippet.")
        code = snapshot(source) if source else action.get("code")
        if (
            not isinstance(code, str)
            or not code.strip()
            or len(code) > 12000
            or "\0" in code
        ):
            raise ValueError("Choose up to 12,000 characters of Python.")
        if extra:
            if not extra.lower().endswith(TABLES):
                raise ValueError("Select a CSV or Excel input.")
            table_rows(snapshot(extra))
        # Include every byte of the proposed code in the review, never only a summary.
        return {
            **proposal,
            "path": source or "Python",
            "diff": code,
            "input": extra,
            "sheet": local.sheets.get(extra, ""),
        }
    if kind == "browse":
        url = action.get("url", "")
        query = action.get("query", "")
        if not isinstance(query, str) or len(query) > 180 or bool(source) == bool(url):
            raise ValueError("Choose one HTML file or URL and an optional keyword.")
        if url:
            target(url)
            if (
                not spec
                and url not in work["goal"].split()
                and not literal_url(work["goal"], url)
            ):
                raise ValueError("Use only an exact HTTPS URL supplied by the user.")
        elif not source.lower().endswith(".html"):
            raise ValueError("Choose a local HTML file.")
        else:
            snapshot(source)
        return {
            **proposal,
            "path": source or url,
            "diff": (source or url) + ("\n" + query if query else ""),
        }
    folder = action.get("folder", "")
    if not source or not isinstance(folder, str) or len(folder) > 150:
        raise ValueError("Invalid file selection or target folder.")
    prefix = default_dir.rstrip("/")
    if prefix and not (folder == prefix or folder.startswith(prefix + "/")):
        folder = prefix + ("/" + folder if folder else "")
    if kind == "convert":
        ext = action.get("format")
        if (
            ext not in ("pdf", "docx", "txt")
            or not source.lower().endswith((".txt", ".md", ".docx", ".pdf"))
            or source.lower().endswith("." + ext)
        ):
            raise ValueError("Choose a different Word, PDF, or text output format.")
        text = snapshot(source)
        name, _ = destination(local, folder, Path(source).stem + "." + ext)
        if len(text) > 250000 or not text.strip():
            raise ValueError("Use a text document up to 250,000 characters.")
        return {
            **proposal,
            "path": name,
            "diff": source + " → " + name + "\n\n" + text,
            "content": text,
            "before": None,
        }
    if not folder or folder == prefix:
        folder = "/".join(x for x in (prefix, "整理" if zh else "Organized") if x)
    _, sha, _ = local.snapshot(source)
    versions[source] = sha
    group = folder + "/" + category(source, zh)
    name, duplicate = destination(local, group, Path(source).name, sha)
    # A duplicate is never removed, even when the requested operation is a move.
    if not duplicate:
        for receipt in work.get("operations", []):
            if (
                receipt["kind"] == "organize"
                and receipt.get("version") == sha
                and Path(receipt["path"]).parent.as_posix() == group
                and local.version(receipt["path"]) == sha
            ):
                name, duplicate = receipt["path"], True
                break
    move = action.get("move") is True
    return {
        **proposal,
        "path": name,
        "move": move,
        "skipped": duplicate,
        "before": None,
        "diff": source + " → " + name,
        "size": local.path(source).stat().st_size,
    }


def literal_url(goal, url):
    import re

    return bool(
        re.search(
            r"(?<![a-zA-Z0-9_/=%.-])"
            + re.escape(url)
            + r"(?=$|[\s，。！？；、'\"<>）)])",
            goal,
        )
    )


def table_rows(text):
    reader = csv_rows(text)
    fields = next(reader)
    if len(text) > 500000:
        raise ValueError("Use a table under 500,000 characters for isolated Python.")
    records = []
    for values in reader:
        if len(records) >= 10000:
            raise ValueError("Use at most 10,000 rows for isolated Python.")
        records.append(dict(zip(fields, values, strict=True)))
    return records


def current(local, pending):
    try:
        if any(
            local.version(name) != version
            for name, version in pending["versions"].items()
        ):
            return False
        if pending["kind"] not in READ_ONLY:
            return not local.path(pending["path"], creating=True).exists()
        return True
    except (OSError, ValueError):
        return False


def ensure_parent(local, name):
    target_path = local.path(name, creating=True)
    parent = local.root
    for part in target_path.relative_to(local.root).parts[:-1]:
        parent = parent / part
        local.path(name, creating=True)
        parent.mkdir(exist_ok=True)
    return local.path(name)


def transfer(local, pending):
    source = pending["action"]["path"]
    name = pending["path"]
    version = pending["versions"][source]
    dest = ensure_parent(local, name)
    original = local.path(source)
    if not current(local, pending):
        return "invalidated"
    if pending["move"]:
        if os.name == "nt":
            # Windows rename fails if the destination exists. Never use replace().
            original.rename(dest)
        else:
            # link() has no overwrite mode. Remove only the verified source, on the same FS.
            os.link(original, dest, follow_symlinks=False)
            if (
                not original.samefile(dest)
                or original.stat().st_nlink != 2
                or digest(dest.read_bytes()) != version
            ):
                return "unknown"
            original.unlink()
    else:
        raw = local.raw(source)
        if digest(raw) != version:
            return "invalidated"
        with local.path(name).open("xb") as file:
            file.write(raw)
    if local.version(name) != version or (pending["move"] and original.exists()):
        return "unknown"
    pending.update(fingerprint=version, saved_bytes=pending["size"])
    return "valid"


def apply(local, pending):
    kind = pending["kind"]
    action = pending["action"]
    source = action.get("path", "")
    effect = "read" if kind in READ_ONLY else "write"
    state = "valid"
    data = {"kind": kind, "source": source}
    if not current(local, pending):
        return (
            "invalidated",
            effect,
            "Input or destination changed. Review again.",
            None,
        )
    if kind == "python":
        extra = pending.get("input")
        local.sheets = {extra: pending.get("sheet", "")} if extra else {}
        rows = []
        if extra:
            text, version, _ = local.snapshot(extra)
            if version != pending["versions"][extra]:
                return "invalidated", effect, "Table changed.", None
            rows = table_rows(text)
        data.update(
            worker(kind, {"code": pending["diff"], "rows": rows}),
            input=extra or "",
            code=pending["diff"],
            sheet=pending.get("sheet", ""),
        )
        result = data["output"] or "Completed with no output."
    elif kind == "browse":
        html = ""
        if source:
            html, version, _ = local.snapshot(source)
            if version != pending["versions"][source]:
                return "invalidated", effect, "HTML changed.", None
        payload = {
            "html": html,
            "query": action.get("query", ""),
            "url": action.get("url", ""),
        }
        data.update(worker(kind, payload), url=payload["url"], query=payload["query"])
        result = (
            data["title"] + "\n" + data["output"]
        ).strip() or "No visible text matched."
    else:
        if kind == "organize":
            state = transfer(local, pending)
            data.update(move=pending["move"])
        else:
            ensure_parent(local, pending["path"])
            state = local.apply(pending)
        data.update(path=pending["path"])
        result = (
            "Saved and verified: " + pending["path"]
            if state == "valid"
            else "Source or target changed. Check both paths before retrying."
        )
    return state, effect, result[:6000], data if state == "valid" else None


def record(w, row, pending, data):
    source = data.get("source")
    if data.get("move") and not data.get("skipped"):
        w.setdefault("moved", {})[source] = pending["path"]
    receipt = {
        "kind": pending["kind"],
        "seq": row["seq"],
        "path": pending["path"],
        "signature": pending["signature"],
        "skipped": bool(data.get("skipped")),
    }
    if pending["kind"] == "organize":
        receipt["version"] = pending["versions"][source]
    row["native"] = data
    w.setdefault("operations", []).append(receipt)
