"""Bounded local operations. Results come from the files, never from model code."""

import csv
import difflib
import io
import json
import re
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation, localcontext

from .documents import TABLES
from .local_tools import Local, sensitive

MAX_INPUTS = 8
MAX_ROWS = 100_000
MAX_RESULT = 1_000
MAX_BYTES = 250_000


def column(fields, key):
    if key in fields:
        return key
    matches = [v for v in fields if v.casefold() == key.casefold()]
    if len(matches) == 1:
        return matches[0]
    raise ValueError("Unknown column. Available: " + ", ".join(fields)[:170])


def csv_rows(text):
    """Require a single well-formed schema, including in columns not being summed."""
    try:
        rows = csv.reader(io.StringIO(text.lstrip("\ufeff"), newline=""), strict=True)
        fields = [x.strip() for x in next(rows, [])]
        if (
            not fields
            or len(fields) > 128
            or not all(fields)
            or len(set(fields)) != len(fields)
        ):
            raise ValueError("Use 1–128 unique, non-empty CSV column names.")
        if any(len(f) > 180 or "\n" in f or "\r" in f for f in fields):
            raise ValueError("CSV header too long or multiline.")
        yield fields
        for row in rows:
            if not row:
                continue
            if len(row) != len(fields):
                raise ValueError(
                    f"CSV line {rows.line_num} has a different column count."
                )
            yield row
    except csv.Error:
        raise ValueError("Malformed CSV. Check quoting and field sizes.") from None


def inspect_source(name, text):
    if name.lower().endswith(TABLES):
        records = csv_rows(text)
        fields = next(records)
        examples = []
        count = 0
        for row in records:
            count += 1
            if count > MAX_ROWS:
                raise ValueError("More than 100,000 records in one file.")
            if count <= 2:
                examples.append([v[:60] for v in row[:12]])
        result = {"columns": fields, "rows": count, "sample": examples}
        if len(safe_text(result)) > 4300:
            result["sample"] = []
        if len(safe_text(result)) > 4300:
            raise ValueError("CSV header too large to inspect safely.")
        return result
    return {
        "lines": len(text.splitlines()),
        "characters": len(text),
        "preview": text[:480],
    }


def number(value, line, name):
    value = value.strip()
    try:
        n = Decimal(value)
        if (
            not n.is_finite()
            or len(value) > 40
            or n.adjusted() > 24
            or n.as_tuple().exponent < -12
            or n.as_tuple().exponent > 24
        ):
            raise InvalidOperation
        return n
    except InvalidOperation:
        raise ValueError(
            f"Invalid number in {name}, data row {line}. Check the column."
        ) from None


def readable(n):
    if not n:
        return "0"
    result = format(n, "f")
    return result.rstrip("0").rstrip(".") if "." in result else result


def aggregate(inputs, action):
    op = action.get("op", "count")
    group, value = action.get("group_by", ""), action.get("column", "")
    match, wanted = action.get("filter_column", ""), action.get("filter_value", "")
    if op not in ("count", "sum", "average", "min", "max"):
        raise ValueError("Choose count, sum, average, min or max.")
    if op != "count" and not value:
        raise ValueError("Choose a numeric column.")
    if bool(match) != ("filter_value" in action):
        raise ValueError("Use both filter_column and filter_value, or neither.")
    buckets = defaultdict(lambda: [0, Decimal(0), None, None])
    total, included = 0, 0
    sums = Decimal(0)
    minimum = maximum = None
    sources = {}
    with localcontext() as ctx:
        ctx.prec = 50
        for name, text in inputs.items():
            if not name.lower().endswith(TABLES):
                raise ValueError("Aggregate requires CSV files.")
            reader = csv_rows(text)
            fields = next(reader)
            gi = (
                fields.index(column(fields, group))
                if group and group != "$file"
                else None
            )
            vi = fields.index(column(fields, value)) if op != "count" else None
            fi = fields.index(column(fields, match)) if match else None
            used = 0
            scanned = 0
            for i, record in enumerate(reader, start=1):
                total += 1
                scanned += 1
                if total > MAX_ROWS:
                    raise ValueError("More than 100,000 records. Select fewer inputs.")
                if fi is not None and record[fi] != wanted:
                    continue
                used += 1
                included += 1
                key = name if group == "$file" else record[gi] if gi is not None else ""
                if len(key) > 500:
                    raise ValueError("Group values exceed 500 characters.")
                b = buckets[key]
                if len(buckets) > MAX_RESULT:
                    raise ValueError(
                        "More than 1,000 groups. Choose a narrower grouping."
                    )
                b[0] += 1
                if vi is not None:
                    n = number(record[vi], i, name)
                    b[1] += n
                    sums += n
                    b[2] = n if b[2] is None else min(b[2], n)
                    b[3] = n if b[3] is None else max(b[3], n)
                    minimum = n if minimum is None else min(minimum, n)
                    maximum = n if maximum is None else max(maximum, n)
            sources[name] = [scanned, used]

        def measure(b):
            count, subtotal, low, high = b
            if op == "count":
                return str(count)
            if op == "sum":
                return readable(subtotal)
            if not count:
                return ""
            if op == "average":
                return readable((subtotal / count).quantize(Decimal("0.000001")))
            return readable(low if op == "min" else high)

        headers = ([group] if group else []) + ["count"]
        if op != "count":
            headers.append(f"{op}({value})")
        rows = []
        for key, b in sorted(buckets.items()):
            data = [str(b[0])] + ([measure(b)] if op != "count" else [])
            rows.append(([key] if group else []) + data)
        return {
            "columns": headers,
            "rows": rows,
            "sources": sources,
            "scanned": total,
            "matched": included,
            "metric": op,
            "total": measure([included, sums, minimum, maximum]),
        }


def reconcile(inputs, action):
    if len(inputs) != 2 or any(not n.lower().endswith(TABLES) for n in inputs):
        raise ValueError("Reconcile requires exactly two CSV files.")
    key = action.get("key", "")
    if not key:
        raise ValueError("Choose a common unique key column.")
    tables = []
    columns = []
    sources = {}
    total = 0
    for name, text in inputs.items():
        reader = csv_rows(text)
        fields = next(reader)
        real_key = column(fields, key)
        idx = fields.index(real_key)
        columns.append([f for f in fields if f != real_key])
        data = {}
        for row in reader:
            total += 1
            if total > MAX_ROWS:
                raise ValueError("At most 100,000 rows across both files.")
            k = row[idx]
            if not k.strip() or len(k) > 300 or k in data:
                raise ValueError("Keys must be non-empty and unique in " + name)
            data[k] = dict(zip(fields, row))
        tables.append(data)
        sources[name] = [len(data), len(data)]
    fields = columns[0]
    if action.get("column"):
        fields = [column(columns[0], action["column"])]
        if fields[0] not in columns[1]:
            raise ValueError("Choose a column present in both files.")
    elif set(columns[0]) != set(columns[1]):
        raise ValueError("Schemas differ. Specify one shared column to compare.")
    left, right = tables
    rows, counts = [], Counter()
    length = 0
    for k in sorted(left.keys() | right.keys()):
        if k not in left or k not in right:
            state = "added" if k in right else "removed"
            counts[state] += 1
            rows.append([k, state, "", "", ""])
            length += len(k)
        else:
            changed = [f for f in fields if left[k][f] != right[k][f]]
            counts["changed" if changed else "unchanged"] += 1
            for f in changed:
                rows.append([k, "changed", f, left[k][f], right[k][f]])
                length += sum(len(cell) for cell in rows[-1])
        if len(rows) > MAX_RESULT or length > MAX_BYTES:
            raise ValueError(
                "Too many differences. Choose one column or smaller inputs."
            )
    return {
        "columns": [key, "change", "field", "before", "after"],
        "rows": rows,
        "sources": sources,
        "scanned": total,
        "counts": dict(counts),
    }


def search_text(inputs, action):
    """Search only the selected documents. Keep line numbers and a bounded excerpt."""
    needle = action.get("query", "").strip()
    if not needle or len(needle) > 120 or any(c in needle for c in "\r\n"):
        raise ValueError("Use one literal search term of 1 to 120 characters.")
    pattern = re.compile(re.escape(needle), re.IGNORECASE)
    matches = []
    total = scanned = 0
    sources = {}
    for name, text in inputs.items():
        if name.lower().endswith(TABLES):
            raise ValueError(
                "Search is for text documents. Use csv or aggregate for CSV files."
            )
        lines = text.splitlines()
        count = 0
        for i, line in enumerate(lines, 1):
            hit = pattern.search(line)
            if not hit:
                continue
            count += 1
            if len(matches) < 120:
                start = max(0, hit.start() - 65)
                end = min(len(line), hit.end() + 100)
                excerpt = (
                    ("…" if start else "")
                    + line[start:end]
                    + ("…" if end < len(line) else "")
                )
                matches.append([name, str(i), excerpt])
        scanned += len(lines)
        total += count
        sources[name] = [len(lines), count]
    return {
        "columns": ["file", "line", "excerpt"],
        "rows": matches,
        "sources": sources,
        "scanned": scanned,
        "matched": total,
        "metric": "search",
        "total": str(total),
        "truncated": len(matches) < total,
    }


def compare(inputs):
    if len(inputs) != 2:
        raise ValueError("Compare requires two text files in before, after order.")
    left, right = inputs
    a, b = (
        inputs[left].splitlines(keepends=True),
        inputs[right].splitlines(keepends=True),
    )
    if max(len(a), len(b)) > 5000 or any(len(s) > 300_000 for s in inputs.values()):
        raise ValueError("Compare at most 5,000 lines and 300 KB per document.")
    changes = difflib.unified_diff(a, b, fromfile=left, tofile=right, n=2)
    patch = []
    size = 0
    for line in changes:
        size += len(line)
        if size > 60_000:
            raise ValueError("Diff is too large. Narrow the task with search.")
        patch.append(line.rstrip("\r\n"))
    return {
        "diff": "\n".join(patch),
        "same": inputs[left] == inputs[right],
        "added": sum(x.startswith("+") for x in patch[2:]),
        "removed": sum(x.startswith("-") for x in patch[2:]),
    }


def safe_text(data):
    text = json.dumps(data, ensure_ascii=False, allow_nan=False)
    if len(text.encode("utf-8")) > MAX_BYTES or sensitive(text):
        raise ValueError("Result exceeds the size or privacy limit.")
    return text


def summarize(data):
    """Only send a bounded preview to the planner. The full table remains local."""
    if "diff" in data:
        return safe_text(
            {**data, "diff": data["diff"][:3500], "truncated": len(data["diff"]) > 3500}
        )
    if "rows" in data and isinstance(data["rows"], list):
        rows = data["rows"]
        preview = {**data, "row_count": len(rows), "rows": []}
        for row in rows[:32]:
            if len(safe_text(preview)) + len(safe_text(row)) > 4000:
                break
            preview["rows"].append(row)
        preview["truncated"] = data.get("truncated", False) or len(
            preview["rows"]
        ) != len(rows)
        return safe_text(preview)
    return safe_text(data)[:4500]


def evaluate(local: Local, action, seen, *, reviewed=None):
    kind = action["action"]
    paths = action.get("paths") or [action["path"]]
    inputs, hashes, metadata = {}, {}, {}
    for name in paths:
        if reviewed is not None and name not in reviewed:
            raise ValueError("Unapproved input.")
        path = local.path(name)
        if path in hashes:
            raise ValueError("Duplicate input. Use each file once.")
        text, version, meta = local.snapshot(name)
        inputs[name] = text
        hashes[path] = version
        if meta:
            metadata[name] = meta
        if reviewed is not None and reviewed[name] != hashes[path]:
            raise ValueError("Source changed. Review the input again.")
    versions = {n: hashes[local.path(n)] for n in inputs}
    if kind == "inspect":
        data = {
            **inspect_source(paths[0], inputs[paths[0]]),
            **metadata.get(paths[0], {}),
        }
        if paths[0].lower().endswith(TABLES):
            data.pop("sheets", None)
            if reviewed is not None:
                data.pop("sample", None)
    elif kind == "search":
        data = search_text(inputs, action)
    elif kind == "aggregate":
        data = aggregate(inputs, action)
    elif kind == "reconcile":
        data = reconcile(inputs, action)
    elif kind == "compare":
        data = compare(inputs)
    else:
        result = local.run_text(action, paths[0], inputs[paths[0]], seen)
        return result[:6000], versions, None
    if kind != "inspect" and metadata:
        sheets = {
            name: meta["sheet"] for name, meta in metadata.items() if "sheet" in meta
        }
        if sheets:
            data["worksheets"] = sheets
    safe_text(data)
    return summarize(data), versions, data if kind != "inspect" else None
