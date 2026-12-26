"""Local conversions. Treat input files and generated text as data, never executable markup."""

import csv
import io
import json
import os
import re
import subprocess
import sys
import threading
from decimal import Decimal
from pathlib import Path
from xml.sax.saxutils import escape

NATIVE = (".docx", ".xlsx", ".pdf")
TABLES = (".csv", ".xlsx")
MAX_RAW = 12 * 1024 * 1024
_parser_slots = threading.BoundedSemaphore(2)
_font_lock = threading.RLock()


def clean_env():
    return {
        k: v
        for k, v in os.environ.items()
        if k.upper()
        in {"SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL"}
    }


def extract(ext, raw, sheet=""):
    if ext not in NATIVE or len(raw) > MAX_RAW or len(sheet) > 31 or "\0" in sheet:
        raise ValueError("Unsupported document or worksheet.")
    try:
        with _parser_slots:
            proc = subprocess.run(
                [
                    sys.executable,
                    "-I",
                    "-B",
                    "-X",
                    "utf8",
                    str(Path(__file__).with_name("_reader.py")),
                    ext,
                    sheet,
                ],
                input=raw,
                capture_output=True,
                check=True,
                timeout=12,
                env={
                    **clean_env(),
                    "OPENBLAS_NUM_THREADS": "1",
                    "OPENPYXL_LXML": "False",
                },
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        result = json.loads(proc.stdout)
    except (subprocess.SubprocessError, OSError, ValueError):
        raise ValueError("Document parser unavailable or timed out.") from None
    if "error" in result:
        raise ValueError(result["error"])
    return result["text"], result["meta"]


def blocks(text):
    if isinstance(text, list):
        for item in text:
            if isinstance(item, list):
                yield -1, item
            else:
                yield from blocks(item)
        return
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        match = re.match(r"^(#{1,4})\s+(.+)", line)
        if match:
            yield min(len(match[1]), 3), match[2]
        else:
            yield 0, line


def word_table(doc, rows):
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Pt, RGBColor

    table = doc.add_table(rows=0, cols=len(rows[0]))
    for i, values in enumerate(rows):
        row = table.add_row()
        props = row._tr.get_or_add_trPr()
        if not i:
            props.append(OxmlElement("w:tblHeader"))
        props.append(OxmlElement("w:cantSplit"))
        for cell, value in zip(row.cells, values, strict=True):
            fill = OxmlElement("w:shd")
            fill.set(
                qn("w:fill"), "1D478C" if not i else "EFF4FB" if i % 2 else "F9FBFE"
            )
            cell._tc.get_or_add_tcPr().append(fill)
            paragraph = cell.paragraphs[0]
            paragraph.paragraph_format.space_before = Pt(4)
            paragraph.paragraph_format.space_after = Pt(4)
            run = paragraph.add_run(value)
            run.font.size = Pt(10)
            if not i:
                run.bold = True
                run.font.color.rgb = RGBColor.from_string("FFFFFF")
    doc.add_paragraph().paragraph_format.space_after = Pt(2)


def word_report(text):
    from docx import Document
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor

    out = io.BytesIO()
    doc = Document()
    section = doc.sections[0]
    section.page_width, section.page_height = Cm(21), Cm(29.7)
    section.left_margin = section.right_margin = Cm(2.4)
    section.top_margin = section.bottom_margin = Cm(2.2)
    doc.core_properties.author = "GAIT Studio"
    for style, size, color in (
        ("Normal", 11, "253653"),
        ("Heading 1", 21, "18356A"),
        ("Heading 2", 15, "1C55B4"),
        ("Heading 3", 12, "18356A"),
    ):
        s = doc.styles[style]
        s.font.name = "Calibri"
        s.font.size = Pt(size)
        s.font.color.rgb = RGBColor.from_string(color)
        s.element.rPr.rFonts.set(qn("w:eastAsia"), "Microsoft YaHei")
        s.paragraph_format.line_spacing = 1.35
        s.paragraph_format.space_after = Pt(7)
    for level, line in blocks(text):
        if level == -1:
            word_table(doc, line)
        elif level:
            doc.add_heading(line, level)
        else:
            doc.add_paragraph(line)
    doc.save(out)
    return out.getvalue()


def pdf_font():
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    from reportlab.pdfbase.ttfonts import TTFError, TTFont

    for name in ("GaitText", "STSong-Light"):
        if name in pdfmetrics.getRegisteredFontNames():
            return name
    candidates = [
        Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts" / "Deng.ttf",
        Path("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"),
        Path("/System/Library/Fonts/Supplemental/Songti.ttc"),
    ]
    for font in candidates:
        if font.is_absolute() and font.is_file():
            try:
                pdfmetrics.registerFont(TTFont("GaitText", str(font)))
                return "GaitText"
            except (OSError, ValueError, TTFError):
                break
    pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
    return "STSong-Light"


def pdf_report(text):
    from reportlab.lib.colors import HexColor
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import LongTable, Paragraph, SimpleDocTemplate, TableStyle

    out = io.BytesIO()
    with _font_lock:
        font = pdf_font()
        styles = [
            ParagraphStyle(
                name=str(level),
                fontName=font,
                fontSize=size,
                leading=size * 1.6,
                textColor=HexColor(color),
                spaceBefore=8 if level else 0,
                spaceAfter=7,
                wordWrap="CJK",
                keepWithNext=bool(level),
            )
            for level, (size, color) in enumerate(
                ((11, "#253653"), (21, "#18356A"), (15, "#1C55B4"), (12, "#18356A"))
            )
        ]
        cellstyles = [
            ParagraphStyle(
                "header" if i == 0 else "cell",
                fontName=font,
                fontSize=10,
                leading=14,
                textColor=HexColor(color),
                wordWrap="CJK",
            )
            for i, color in enumerate(("#FFFFFF", "#253653"))
        ]
        story = []
        for level, line in blocks(text):
            if level != -1:
                story.append(
                    Paragraph(escape(line).replace("\t", "    "), styles[level])
                )
                continue
            values = [
                [Paragraph(escape(v), cellstyles[int(i > 0)]) for v in row]
                for i, row in enumerate(line)
            ]
            width = (A4[0] - 112) / len(line[0])
            table = LongTable(
                values,
                colWidths=[width] * len(line[0]),
                repeatRows=1,
                splitInRow=1,
                spaceAfter=10,
            )
            table.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, 0), HexColor("#1D478C")),
                        (
                            "ROWBACKGROUNDS",
                            (0, 1),
                            (-1, -1),
                            [HexColor("#EFF4FB"), HexColor("#F9FBFE")],
                        ),
                        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                        ("TOPPADDING", (0, 0), (-1, -1), 6),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                        ("LEFTPADDING", (0, 0), (-1, -1), 8),
                    ]
                )
            )
            story.append(table)
        doc = SimpleDocTemplate(
            out,
            pagesize=A4,
            leftMargin=56,
            rightMargin=56,
            topMargin=54,
            bottomMargin=54,
            author="GAIT Studio",
        )
        doc.build(story)
    return out.getvalue()


def workbook(columns, rows, numeric=()):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    out = io.BytesIO()
    book = Workbook()
    book.properties.creator = "GAIT Studio"
    ws = book.active
    ws.title = "Results"
    ws.freeze_panes = "A2"
    ws.sheet_view.showGridLines = False
    widths = [12] * len(columns)
    for i, row in enumerate([columns, *rows], 1):
        if len(row) != len(columns):
            raise ValueError("Inconsistent table width.")
        for j, value in enumerate(row, 1):
            s = str(value)
            if len(s) > 32767 or re.search(r"[\x00-\x08\x0b-\x0c\x0e-\x1f]", s):
                raise ValueError("Cell cannot be represented in Excel.")
            width = sum(2 if ord(c) > 255 else 1 for c in s)
            widths[j - 1] = max(widths[j - 1], min(60, width + 4))
            cell = ws.cell(i, j)
            if (
                i > 1
                and j - 1 in numeric
                and re.fullmatch(r"-?\d+(?:\.\d+)?", s)
                and len(s.strip("-").replace(".", "")) <= 15
            ):
                cell.value = Decimal(s)
            else:
                cell.value = s
                cell.data_type = "s"  # Never interpret user text as a formula or a URL.
            cell.alignment = Alignment(vertical="center", wrap_text=True)
            if i == 1:
                cell.font = Font(bold=True, color="FFFFFF")
                cell.fill = PatternFill("solid", fgColor="214D96")
            elif i % 2 == 0:
                cell.fill = PatternFill("solid", fgColor="EEF4FD")
    ws.row_dimensions[1].height = 26
    for j, width in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(j)].width = width
    ws.auto_filter.ref = ws.dimensions
    book.save(out)
    return out.getvalue()


def report_bytes(ext, sections):
    plain = "\n".join(
        x if isinstance(x, str) else "\n".join("\t".join(row) for row in x)
        for x in sections
    )
    if len(plain) > 250000 or re.search(r"[\x00-\x08\x0b-\x0c\x0e-\x1f]", plain):
        raise ValueError("Report exceeds output limits.")
    if ext == ".docx":
        return word_report(sections)
    if ext == ".pdf":
        return pdf_report(sections)
    raise ValueError("Unsupported report type.")


def numeric_columns(data):
    size = len(data["columns"])
    metric = data.get("metric")
    if metric == "count":
        return [size - 1]
    if metric in ("sum", "min", "max", "average"):
        return [size - 2, size - 1]
    if metric == "search":
        return [1]
    return []


def render(ext, text, numeric=()):
    if (
        len(text) > 250000
        or not text.strip()
        or re.search(r"[\x00-\x08\x0b-\x0c\x0e-\x1f]", text)
    ):
        raise ValueError("Invalid document text.")
    if ext == ".xlsx":
        rows = csv.reader(io.StringIO(text, newline=""), strict=True)
        return workbook(next(rows), list(rows), numeric)
    if ext == ".docx":
        return word_report(text)
    if ext == ".pdf":
        return pdf_report(text)
    raise ValueError("Unsupported document format.")
