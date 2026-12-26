"""Read an untrusted document from stdin. No workspace paths or model credentials."""

import csv
import io
import json
import os
import sys
from datetime import date, time
from zipfile import BadZipFile, ZipFile

MAX_TEXT = 1_500_000
MAX_RAW = 12 * 1024 * 1024


class Rejected(ValueError):
    pass


def limit_memory():
    # Bound the entire parser, including native allocations and PDF decompression.
    limit = 512 * 1024 * 1024
    if os.name == "nt":
        import ctypes as c
        from ctypes import wintypes as w

        class Basic(c.Structure):
            _fields_ = [
                ("times", c.c_longlong * 2),
                ("flags", w.DWORD),
                ("working_set", c.c_size_t * 2),
                ("processes", w.DWORD),
                ("affinity", c.c_size_t),
                ("priority", w.DWORD),
                ("scheduling", w.DWORD),
            ]

        class Extended(c.Structure):
            _fields_ = [
                ("basic", Basic),
                ("io", c.c_ulonglong * 6),
                ("process_limit", c.c_size_t),
                ("rest", c.c_size_t * 3),
            ]

        kernel = c.WinDLL("kernel32")
        kernel.CreateJobObjectW.restype = w.HANDLE
        kernel.GetCurrentProcess.restype = w.HANDLE
        kernel.SetInformationJobObject.argtypes = [
            w.HANDLE,
            c.c_int,
            c.c_void_p,
            w.DWORD,
        ]
        kernel.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
        job = kernel.CreateJobObjectW(None, None)
        info = Extended()
        info.basic.flags = 0x100  # JOB_OBJECT_LIMIT_PROCESS_MEMORY
        info.process_limit = limit
        if (
            not job
            or not kernel.SetInformationJobObject(job, 9, c.byref(info), c.sizeof(info))
            or not kernel.AssignProcessToJobObject(job, kernel.GetCurrentProcess())
        ):
            raise Rejected("Cannot apply the document memory limit.")
    elif sys.platform.startswith("linux"):
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (limit, limit))


def office(raw):
    try:
        archive = ZipFile(io.BytesIO(raw))
    except BadZipFile:
        raise Rejected("Use an unencrypted .docx or .xlsx file.") from None
    parts = archive.infolist()
    if (
        len(parts) > 3000
        or len(set(archive.namelist())) != len(parts)
        or sum(x.file_size for x in parts) > 48 * 1024 * 1024
        or any(
            x.flag_bits & 1
            or x.file_size > 24 * 1024 * 1024
            or x.filename.startswith(("/", ".."))
            or "\\" in x.filename
            or "/../" in x.filename
            or x.filename.lower().endswith(("vbaproject.bin", ".exe"))
            or "/embeddings/" in x.filename.lower()
            for x in parts
        )
    ):
        raise Rejected(
            "Large, embedded, encrypted or active Office content is unsupported."
        )
    return archive


def word(archive):
    from defusedxml.ElementTree import fromstring

    ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    root = fromstring(archive.read("word/document.xml"), forbid_dtd=True)
    body = root.find(ns + "body")
    if body is None:
        raise Rejected("Missing Word document body.")

    def paragraph(p):
        return "".join(
            (node.text or "")
            if node.tag == ns + "t"
            else "\t"
            if node.tag == ns + "tab"
            else "\n"
            for node in p.iter()
            if node.tag in (ns + "t", ns + "tab", ns + "br", ns + "cr")
        )

    lines = []
    tables = 0
    for part in body:
        if part.tag == ns + "p":
            lines.append(paragraph(part))
        elif part.tag == ns + "tbl":
            tables += 1
            for row in part.findall(ns + "tr"):
                lines.append(
                    "\t".join(
                        " ".join(paragraph(p) for p in cell.iter(ns + "p"))
                        for cell in row.findall(ns + "tc")
                    )
                )
    text = "\n".join(lines)
    if not text.strip():
        raise Rejected("No readable Word paragraphs or tables.")
    return text, {"tables": tables}


def workbook(raw, sheet):
    from openpyxl import load_workbook

    book = load_workbook(
        io.BytesIO(raw),
        read_only=True,
        data_only=False,
        keep_links=False,
        keep_vba=False,
    )
    try:
        sheets = [ws.title for ws in book.worksheets if ws.sheet_state == "visible"]
        if not sheets or len(sheets) > 100 or (sheet and sheet not in sheets):
            raise Rejected(
                "Select a visible worksheet from a workbook with at most 100 sheets."
            )
        ws = book[sheet or sheets[0]]
        if (ws.max_column or 0) > 128 or (ws.max_row or 0) > 100001:
            raise Rejected("Use at most 128 columns and 100,000 data rows.")
        # Ignore false dimension hints. Check every actual row as well.
        ws.reset_dimensions()
        buf = io.StringIO(newline="")
        writer = csv.writer(buf)
        formulas = 0
        width = 0
        for i, row in enumerate(ws.iter_rows(), 1):
            if i > 100001 or len(row) > 128:
                raise Rejected("Use at most 128 columns and 100,000 data rows.")
            values = []
            for cell in row:
                value = cell.value
                if cell.data_type == "f":
                    formulas += 1
                    value = str(getattr(value, "text", value))
                    if not value.startswith("="):
                        value = "=" + value
                elif isinstance(value, (date, time)):
                    value = value.isoformat()
                values.append("" if value is None else str(value))
            while values and not values[-1]:
                values.pop()
            if not values:
                continue
            if not width:
                width = len(values)
            if len(values) > width:
                raise Rejected(
                    "Worksheet contains values beyond its header. Use one table per sheet."
                )
            writer.writerow(values + [""] * (width - len(values)))
            if buf.tell() > MAX_TEXT:
                raise Rejected("Worksheet exceeds the extracted text limit.")
        return buf.getvalue(), {
            "sheet": ws.title,
            "sheets": sheets,
            "formulas": formulas,
        }
    finally:
        book.close()


def pdf(raw):
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(raw), strict=False)
    if reader.is_encrypted:
        raise Rejected("Encrypted PDFs are unsupported.")
    if len(reader.pages) > 250:
        raise Rejected("Use a PDF with at most 250 pages.")
    out = io.StringIO()
    empty = []
    for i, page in enumerate(reader.pages, 1):
        text = (page.extract_text() or "").strip()
        if not text:
            empty.append(i)
        out.write(f"[Page {i}]\n{text}\n")
        if out.tell() > MAX_TEXT:
            raise Rejected("PDF exceeds the extracted text limit.")
    if len(empty) == len(reader.pages):
        raise Rejected("No selectable PDF text. Scanned pages need OCR first.")
    return out.getvalue(), {"pages": len(reader.pages), "empty_pages": empty}


def parse(ext, raw, sheet):
    if len(raw) > MAX_RAW:
        raise Rejected("Document exceeds 12 MiB.")
    if ext == ".pdf":
        text, info = pdf(raw)
    else:
        with office(raw) as archive:
            if ext == ".docx":
                text, info = word(archive)
            elif ext == ".xlsx":
                text, info = workbook(raw, sheet)
            else:
                raise Rejected("Unsupported format.")
    if len(text) > MAX_TEXT:
        raise Rejected("Document exceeds the extracted text limit.")
    return {"text": text, "meta": info}


if __name__ == "__main__":
    try:
        limit_memory()
        response = parse(sys.argv[1], sys.stdin.buffer.read(MAX_RAW + 1), sys.argv[2])
    except Rejected as exc:
        response = {"error": str(exc)}
    except Exception:  # noqa: BLE001 - never leak paths or raw worker exceptions across this boundary
        response = {"error": "Document unreadable, damaged or outside safety limits."}
    sys.stdout.buffer.write(json.dumps(response, ensure_ascii=False).encode("utf-8"))
