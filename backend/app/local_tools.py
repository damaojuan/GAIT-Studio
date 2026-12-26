"""Tools constrained to the chosen directory. Model text is never executable."""

import ast
import csv
import difflib
import hashlib
import io
import json
import os
import re
import stat
import tempfile
from collections import Counter
from pathlib import Path

from .documents import MAX_RAW, NATIVE, TABLES, extract, render

EXCLUDED = {
    "node_modules",
    "dist",
    "build",
    "target",
    "outputs",
    "__pycache__",
    "logs",
    "vendor",
    "checkpoints",
}
EDITABLE = {
    *NATIVE,
    ".md",
    ".txt",
    ".csv",
    ".py",
    ".tsx",
    ".ts",
    ".js",
    ".jsx",
    ".css",
    ".html",
    ".json",
    ".toml",
    ".yaml",
    ".yml",
    ".sql",
    ".rs",
    ".java",
    ".cpp",
    ".c",
    ".h",
    ".go",
}
PRIVATE = re.compile(
    r"(?i)(?:passwd|password|credential|secret|api[-_]?key|token|private[-_]?key|id_rsa|\.env)"
)
PRIVATE_FIELD = re.compile(
    r"(?i)(?:password|passwd|credentials?|secret|api[ _-]?key|private[ _-]?key|"
    r"(?:^|[ _-])(?:access[ _-]?|refresh[ _-]?|auth[ _-]?)?token$|密码|密钥|令牌)"
)
KEYS = re.compile(
    r"(?i)(?:\bsk-[a-z0-9_-]{16,}|\bgh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|"
    r"-----BEGIN .{0,15}PRIVATE KEY-----|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|"
    r"AIza[a-z0-9_-]{35}|Bearer\s+[\w+/.=-]{16,}|"
    r"(?:api[ _-]?key|password|access[ _-]?token|client[ _-]?secret|refresh[ _-]?token)"
    r"""[\"']?\s*[:=]\s*[\"']?[^\s\"',}{]{8,})"""
)


def sensitive(text):
    for name in ("DEEPSEEK_API_KEY", "OPENAI_API_KEY"):
        configured = os.getenv(name, "").strip()
        if configured and configured in text:
            return True
    return bool(KEYS.search(text))


MANUAL = """list: list supported relative file paths recursively, optionally filter by path (directory or filename fragment).
read: path is one exact relative file path. Supports Word .docx, text PDF, and Excel .xlsx (first visible sheet). Optional start is the first line (1-based).
search: query is a required literal substring to find in the contents of files, path is an optional file or folder filter.
csv: path is a CSV or XLSX table. Optional query is a column name to count values of that column.
check: path is a Python file for syntax checking. No code execution.
write: path and content (complete new text) to create a new .docx or .pdf or create/update a text file, requires user review. For an existing file you must read it first. No deletion, no shell, no hidden files."""


def digest(text):
    return hashlib.sha256(
        text if isinstance(text, bytes) else text.encode()
    ).hexdigest()


def allowed(name):
    return (
        name
        and name not in (".", "..")
        and not name.startswith(".")
        and name.lower() not in EXCLUDED
        and not PRIVATE.search(name)
        and not sensitive(name)
        and not re.search(r'[<>:"\\|?*\x00-\x1f]|[. ]$', name)
    )


def linked(p):
    return p.is_symlink() or (
        p.exists()
        and bool(
            getattr(p.lstat(), "st_file_attributes", 0)
            & stat.FILE_ATTRIBUTE_REPARSE_POINT
        )
    )


class Local:
    def __init__(self, root):
        self.root = Path(root).resolve(strict=True)
        self.sheets = {}
        self._cache = {}
        self.page = None
        self.column_retry = None
        self.csv_version = None

    def path(self, name, *, creating=False):
        parts = name.split("/")
        if not all(allowed(p) for p in parts):
            raise ValueError("Unsupported path. Use a relative workspace path.")
        target = self.root
        for part in parts:
            target = target / part
            if linked(target) or target.is_reserved():
                raise ValueError("Links and special files are excluded.")
        if (
            not target.resolve().is_relative_to(self.root)
            or target.suffix.lower() not in EDITABLE
            or (not creating and not target.parent.is_dir())
        ):
            raise ValueError("Use a supported file in an existing directory.")
        if target.exists() and (
            not target.is_file()
            or target.stat().st_nlink != 1
            or target.stat().st_size
            > (MAX_RAW if target.suffix.lower() in NATIVE else 1500000)
        ):
            raise ValueError("File too large, shared or not a regular file.")
        return target

    def names(self, fragment=""):
        count = 0
        for base, dirs, names in os.walk(self.root):
            here = Path(base)
            dirs[:] = sorted(d for d in dirs if allowed(d) and not linked(here / d))
            for name in sorted(names):
                rel = (here / name).relative_to(self.root).as_posix()
                if fragment.lower() not in rel.lower():
                    continue
                try:
                    self.path(rel)
                except (OSError, ValueError):
                    continue
                yield rel
                count += 1
                if count >= 500:
                    return

    def raw(self, name):
        target = self.path(name)
        limit = MAX_RAW if target.suffix.lower() in NATIVE else 1500000
        with target.open("rb") as source:
            raw = source.read(limit + 1)
        if len(raw) > limit:
            raise ValueError("File too large.")
        return raw

    def version(self, name):
        return digest(self.raw(name))

    def snapshot(self, name):
        raw = self.raw(name)
        version = digest(raw)
        suffix = Path(name).suffix.lower()
        meta = {}
        if suffix in NATIVE:
            sheet = self.sheets.get(name, "")
            key = (version, suffix, sheet)
            if key not in self._cache:
                if len(self._cache) >= 8:
                    self._cache.clear()
                self._cache[key] = extract(suffix, raw, sheet)
            text, meta = self._cache[key]
            if any(
                sensitive(label) or PRIVATE.search(label)
                for label in meta.get("sheets", [])
            ):
                raise ValueError("File excluded by privacy filter.")
        else:
            text = raw.decode("utf-8")
        if "\0" in text or sensitive(text):
            raise ValueError("File excluded by privacy filter.")
        if name.lower().endswith(TABLES):
            try:
                header = next(
                    csv.reader(io.StringIO(text.lstrip("\ufeff")), strict=True), []
                )
            except csv.Error:
                raise ValueError("Invalid CSV header.") from None
            if any(PRIVATE_FIELD.search(c.strip()) for c in header):
                raise ValueError("File excluded by privacy filter.")
        return text, version, meta

    def read(self, name):
        return self.snapshot(name)[0]

    def proposal(self, a, seen):
        name = a["path"]
        target = self.path(name)
        suffix = target.suffix.lower()
        if suffix in NATIVE and target.exists():
            raise ValueError(
                "Choose a new file. Office documents and PDFs cannot be overwritten."
            )
        if suffix == ".xlsx" and not a.get("source"):
            raise ValueError("Export a verified table to create an Excel workbook.")
        old = self.read(name) if target.exists() else None
        new = a["content"]
        if (
            not isinstance(new, str)
            or not new.strip()
            or len(new) > (250000 if a.get("source") and suffix in TABLES else 24000)
            or sensitive(new)
            or "\0" in new
        ):
            raise ValueError(
                "Expected a nonempty, non-sensitive text file under 24k characters."
            )

        if old == new:
            return None
        if old is not None and (len(old) > 24000 or seen.get(name) != digest(old)):
            raise ValueError(
                "Read the current version before editing. Only small files can be replaced."
            )
        if target.suffix.lower() == ".py":
            ast.parse(new)
        diff = "\n".join(
            difflib.unified_diff(
                (old or "").splitlines(),
                new.splitlines(),
                fromfile=name if old is not None else "/dev/null",
                tofile=name,
                lineterm="",
            )
        )
        return {
            "path": name,
            "diff": diff or "Line endings changed",
            "content": new,
            "before": digest(old) if old is not None else None,
            **({"numeric": a.get("numeric", [])} if suffix == ".xlsx" else {}),
        }

    def apply(self, p):
        name = p["path"]
        target = self.path(name)
        suffix = target.suffix.lower()
        if suffix in NATIVE:
            if target.exists() or p.get("before") is not None:
                return "invalidated"
            raw = render(suffix, p["content"], p.get("numeric", ()))
            if not raw or len(raw) > MAX_RAW:
                raise ValueError("Output exceeds the document size limit.")
            with self.path(name).open("xb") as out:
                out.write(raw)
            p.update(fingerprint=digest(raw), saved_bytes=len(raw))
            return "valid" if self.version(name) == p["fingerprint"] else "unknown"
        old = digest(self.read(name)) if target.exists() else None
        if old != p["before"]:
            return "invalidated"
        if old is None:
            with target.open("xb") as out:
                out.write(p["content"].encode())
        else:
            with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as out:
                tmp = Path(out.name)
                out.write(p["content"].encode())
            try:
                tmp.chmod(stat.S_IMODE(target.stat().st_mode))
                if digest(self.read(name)) != old:
                    return "invalidated"
                os.replace(tmp, target)
            finally:
                tmp.unlink(missing_ok=True)
        return "valid" if self.read(name) == p["content"] else "unknown"

    def run(self, a, seen):
        self.page = None
        self.column_retry = None
        self.csv_version = None
        action = a["action"]
        name = str(a.get("path", "")).removeprefix("./")
        query = str(a.get("query", "")).strip()
        if action == "list":
            paths = list(self.names("" if name in (".", "/") else name.strip("/")))
            return f"{len(paths)} supported files (limit 500)\n" + "\n".join(paths)
        if action == "search":
            if not query:
                raise ValueError("Specify a literal query.")
            matches = []
            for rel in self.names(name if name != "." else ""):
                if rel.lower().endswith(NATIVE) and rel != name:
                    continue
                try:
                    text = self.read(rel)
                except (ValueError, OSError):
                    continue
                for i, line in enumerate(text.splitlines(), 1):
                    if query.lower() in line.lower():
                        matches.append(f"{rel}:{i} {line[:190]}")
                        if len(matches) == 25:
                            return "First 25 matches\n" + "\n".join(matches)
            return "\n".join(matches) or "No matches in supported files."
        if action not in {"read", "check", "csv"}:
            raise ValueError("Unknown tool.")
        return self.run_text(a, name, self.read(name), seen)

    def run_text(self, a, name, text, seen):
        """Use exactly the same snapshot that was checked and fingerprinted."""
        self.page = None
        self.column_retry = None
        self.csv_version = None
        action = a["action"]
        query = str(a.get("query", "")).strip()
        if action == "check":
            if not name.lower().endswith(".py"):
                raise ValueError("Syntax check accepts only Python files.")
            ast.parse(text)
            return f"{name}: syntax OK"
        if action == "csv":
            rows = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
            fields = rows.fieldnames or []
            self.csv_version = digest(text)
            if query and query not in fields:
                matches = [f for f in fields if f.casefold() == query.casefold()]
                if len(matches) == 1 and not sensitive(matches[0]):
                    self.column_retry = matches[0]
                raise ValueError("Choose a column: " + ", ".join(fields))
            counts = Counter()
            n = 0
            for row in rows:
                n += 1
                if query:
                    counts[row.get(query)] += 1
            if query:
                return json.dumps(
                    {"rows": n, "column": query, "counts": counts.most_common(60)},
                    ensure_ascii=False,
                )
            return f"Rows: {n}, columns ({len(fields)}): {', '.join(fields)}"
        start = max(1, int(a.get("start") or 1))
        lines = text.splitlines()
        if start > max(1, len(lines)):
            raise ValueError("Start line exceeds the document length.")
        seen[name] = digest(text)
        chunks = []
        length = 0
        for line in lines[start - 1 : start + 119]:
            if length + len(line) > 4900:
                break
            chunks.append(line)
            length += len(line) + 1
        end = start - 1 + len(chunks)
        self.read_span = (start, end, len(lines))
        if end < len(lines):
            self.page = {
                "complete": False,
                "total_lines": len(lines),
                "next": end + 1 if chunks else None,
            }
        if not chunks and start <= len(lines):
            return (
                f"Partial line {start}, longer than display limit. Not complete.\n"
                + lines[start - 1][:4800]
            )
        hint = f". Continue with start={end + 1}" if end < len(lines) else ""
        return f"{len(lines)} lines, showing {start} to {end}{hint}\n" + "\n".join(
            chunks
        )
