"""On-demand file previews and report downloads. These endpoints do not write files."""

import csv
import io
import json
from pathlib import Path
from typing import Literal

from fastapi import HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field

from .documents import NATIVE, TABLES, numeric_columns, report_bytes, workbook
from .local_tools import Local, sensitive


class Preview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    space: str = Field(min_length=1, max_length=100)
    path: str = Field(min_length=1, max_length=380)
    sheet: str = Field(default="", max_length=31)
    start: int = Field(default=0, ge=0, le=1500000)


def preview(local, request):
    name = request.path
    suffix = Path(name).suffix.lower()
    if suffix not in NATIVE + (".txt", ".md", ".html", ".py", ".csv"):
        raise ValueError("Select a supported document.")
    local.sheets = {name: request.sheet}
    text, _, meta = local.snapshot(name)
    if suffix in TABLES:
        reader = csv.reader(
            io.StringIO(text.removeprefix("\ufeff"), newline=""), strict=True
        )
        headers = next(reader, [])
        if len(headers) > 128 or any(len(column) > 256 for column in headers):
            raise ValueError("Use a smaller table with short column names.")
        sample = []
        count = 0
        for line in reader:
            if not line:
                continue
            if request.start <= count < request.start + 8:
                sample.append(
                    [
                        value[:120] + ("…" if len(value) > 120 else "")
                        for value in line[:128]
                    ]
                )
            count += 1
        return {
            **meta,
            "headers": headers,
            "sample": sample,
            "rows": count,
            "start": request.start,
        }
    return {
        **meta,
        "text": text[request.start : request.start + 3500],
        "start": request.start,
        "length": len(text),
    }


TYPES = {
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "pdf": "application/pdf",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


def report(events, en):
    lines = [
        "# " + ("Task report" if en else "任务报告"),
        events[-1]["at"][:10] + "   ·   GAIT Studio",
        "## " + ("Request" if en else "任务要求"),
        events[0]["text"],
        "## " + ("Result" if en else "结果"),
        events[-1]["text"],
    ]
    for event in events[1:-1]:
        if event["type"] != "tool" or event.get("state") != "valid":
            continue
        d = event.get("data") or {}
        native = event.get("native") or {}
        if "columns" in d:
            lines.append("## " + ("Verified table" if en else "核验结果"))
            if "total" in d:
                lines.append(
                    ("Overall result  " if en else "汇总结果  ") + str(d["total"])
                )
            source = [d["columns"], *d["rows"][:80]]
            table = [
                [str(v)[:180] + ("…" if len(str(v)) > 180 else "") for v in row[:6]]
                for row in source
            ]
            if len(table) > 1:
                lines.append(table)
            else:
                lines.append("No matches" if en else "没有匹配项")
            if len(d["rows"]) > 80 or len(d["columns"]) > 6 or d.get("truncated"):
                lines.append(
                    "Partial table. Use the result view for details."
                    if en
                    else "此处为部分结果，详情请查看会话中的表格。"
                )
        if "diff" in d:
            lines.append("## " + ("Differences" if en else "文本差异"))
            lines.append(d["diff"] or ("Identical" if en else "内容相同"))
        if native.get("kind") in ("python", "browse"):
            lines.append(
                "## "
                + (
                    native.get("title")
                    or ("Python" if native["kind"] == "python" else "HTML")
                )
            )
            lines.append(native.get("url") or native.get("source", ""))
            lines.append(native.get("output", ""))
            if native.get("truncated"):
                lines.append("Excerpt" if en else "仅展示部分内容")
        if event.get("file"):
            lines.append(("Saved  " if en else "已保存  ") + event["file"]["name"])
    if events[0].get("files"):
        lines.append("## " + ("Inputs" if en else "输入文件"))
        for name in events[0]["files"]:
            sheet = events[0].get("sheets", {}).get(name)
            lines.append(name + ("  ·  " + sheet if sheet else ""))
    return lines


def export(events, fmt, lang):
    row = events[-1]
    if fmt == "xlsx":
        data = row.get("data") or {}
        if row.get("state") != "valid" or "columns" not in data:
            raise HTTPException(409)
        numeric = numeric_columns(data)
        if sensitive(json.dumps(data, ensure_ascii=False)):
            raise HTTPException(409)
        return workbook(data["columns"], data["rows"], numeric)
    if (
        row["type"] != "answer"
        or not events[0].get("plan")
        or any(e.get("state") in ("invalidated", "unknown") for e in events)
    ):
        raise HTTPException(409)
    text = report(events, lang == "en")
    if sensitive(json.dumps(text, ensure_ascii=False)):
        raise HTTPException(409)
    return report_bytes("." + fmt, text)


def register(api, app):
    @api.post("/document-preview")
    def read_document(req: Preview, response: Response):
        folder = app.state.agent.folders.get(req.space)
        if not folder:
            raise HTTPException(404)
        response.headers["Cache-Control"] = "no-store"
        try:
            return preview(Local(folder), req)
        except (OSError, ValueError, csv.Error) as exc:
            detail = (
                str(exc)
                if type(exc) is ValueError and not sensitive(str(exc))
                else "unsupported_document"
            )
            raise HTTPException(422, detail) from None

    @api.get("/threads/{key}/exports/{seq}")
    def download_report(
        key: str,
        seq: int,
        fmt: Literal["pdf", "docx", "xlsx"],
        lang: Literal["zh", "en"] = "zh",
    ):
        service = app.state.agent
        with service.lock:
            t = service.fetch(key)
            if t["workspace"] != "local" or seq < 1 or seq > len(t["events"]):
                raise HTTPException(404)
            last = t["events"][seq - 1]
            if last["type"] != ("tool" if fmt == "xlsx" else "answer"):
                raise HTTPException(409)
            start = next(
                (e["seq"] for e in reversed(t["events"][:seq]) if e["type"] == "user"),
                None,
            )
            if start is None:
                raise HTTPException(404)
            from copy import deepcopy

            batch = deepcopy(t["events"][start - 1 : seq])
        try:
            content = export(batch, fmt, lang)
        except (ValueError, OSError, TypeError):
            raise HTTPException(422, "unsupported_export") from None
        return Response(
            content,
            media_type=TYPES[fmt],
            headers={
                "Content-Disposition": f'attachment; filename="GAIT-{seq}.{fmt}"',
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )
