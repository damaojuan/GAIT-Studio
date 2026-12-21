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
    configured = os.getenv("DEEPSEEK_API_KEY", "").strip()
    return bool(configured and configured in text) or bool(KEYS.search(text))


MANUAL = """list: list supported relative file paths recursively, optionally filter by path (directory or filename fragment).
read: path is one exact relative file path. Optional start is the first line (1-based).
search: query is a required literal substring to find in the contents of files, path is an optional file or folder filter.
csv: path is a CSV file. Optional query is a column name to count values of that column.
check: path is a Python file for syntax checking. No code execution.
write: path and content (complete new text) to create or update one text file, requires user review. For an existing file you must read it first. No deletion, no shell, no binary or hidden files."""


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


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
        and bool(getattr(p.lstat(), "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)
    )


class Local:
    def __init__(self, root):
        self.root = Path(root).resolve(strict=True)

    def path(self, name):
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
            or not target.parent.is_dir()
        ):
            raise ValueError("Use a supported text file in an existing directory.")
        if target.exists() and (
            not target.is_file() or target.stat().st_nlink != 1 or target.stat().st_size > 1500000
        ):
            raise ValueError("File too large, shared or not a regular file.")
        return target

    def names(self, fragment=""):
        count = 0
        for base, dirs, names in os.walk(self.root):
            here = Path(base)
            dirs[:] = sorted(
                d
                for d in dirs
                if allowed(d) and not linked(here / d)
            )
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

    def read(self, name):
        text = self.path(name).read_bytes().decode("utf-8")
        if "\0" in text or sensitive(text):
            raise ValueError("File excluded by privacy filter.")
        if name.lower().endswith(".csv"):
            try:
                header = next(csv.reader(io.StringIO(text.lstrip("\ufeff")), strict=True), [])
            except csv.Error:
                raise ValueError("Invalid CSV header.") from None
            if any(PRIVATE_FIELD.search(c.strip()) for c in header):
                raise ValueError("File excluded by privacy filter.")
        return text

    def proposal(self, a, seen):
        name = a["path"]
        target = self.path(name)
        old = self.read(name) if target.exists() else None
        new = a["content"]
        if (
            not isinstance(new, str)
            or not new.strip()
            or len(new) > 24000
            or sensitive(new)
            or "\0" in new
        ):
            raise ValueError("Expected a nonempty, non-sensitive text file under 24k characters.")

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
        }

    def apply(self, p):
        name = p["path"]
        target = self.path(name)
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
        text = self.read(name)
        if action == "check":
            ast.parse(text)
            return f"{name}: syntax OK"
        if action == "csv":
            rows = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
            fields = rows.fieldnames or []
            if query and query not in fields:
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
        seen[name] = digest(text)
        chunks = []
        length = 0
        for line in lines[start - 1 : start + 119]:
            if length + len(line) > 4900:
                break
            chunks.append(line)
            length += len(line) + 1
        end = start - 1 + len(chunks)
        if not chunks and start <= len(lines):
            return (
                f"Partial line {start}, longer than display limit. Not complete.\n"
                + lines[start - 1][:4800]
            )
        hint = f". Continue with start={end + 1}" if end < len(lines) else ""
        return f"{len(lines)} lines, showing {start} to {end}{hint}\n" + "\n".join(chunks)
