"""On-demand, read-only CSV inspection in the selected local workspace."""

import csv
import io
import re
from collections import Counter
from decimal import Decimal, localcontext

from pydantic import BaseModel, ConfigDict, Field

from .local_tools import Local

NUMBER = re.compile(r"[+-]?(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,12})?")


class CsvRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    space: str = Field(min_length=1, max_length=100)
    path: str = Field(min_length=1, max_length=1024)
    column: int = Field(ge=0, lt=100)


class CsvStats(BaseModel):
    minimum: str
    maximum: str
    mean: str


class CsvPreview(BaseModel):
    headers: list[str]
    sample: list[list[str]]
    rows: int
    column: int
    blank: int
    distinct: int
    top: list[tuple[str, int]]
    numeric: CsvStats | None


def numeric_stats(values: Counter) -> CsvStats | None:
    if not values or not all(NUMBER.fullmatch(x.strip()) for x in values):
        return None
    # Keep integer precision and avoid treating identifiers with leading zeroes as numbers.
    with localcontext() as ctx:
        ctx.prec = 42
        pairs = [(Decimal(x), n) for x, n in values.items()]
        total = sum(x * n for x, n in pairs)
        ctx.prec = 12
        mean = total / values.total()
        return CsvStats(
            minimum=str(min(x for x, _ in pairs)),
            maximum=str(max(x for x, _ in pairs)),
            mean=format(mean.normalize(), "f"),
        )


def inspect_csv(folder, request: CsvRequest) -> CsvPreview:
    if not request.path.lower().endswith(".csv"):
        raise ValueError
    # Same path, link, size and content checks as the agent's local tools.
    text = Local(folder).read(request.path)
    rows = csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline=""), strict=True)
    try:
        headers = next(rows, [])
        if not 0 <= request.column < len(headers) <= 100 or any(
            len(h) > 256 for h in headers
        ):
            raise ValueError
        sample = []
        values = Counter()
        total = blank = 0
        for row in rows:
            if not row:
                continue
            if len(row) > len(headers):
                raise ValueError
            total += 1
            if len(sample) < 8:
                sample.append([v if len(v) <= 120 else v[:119] + "…" for v in row])
            value = row[request.column] if request.column < len(row) else ""
            if value.strip():
                values[value] += 1
            else:
                blank += 1
    except csv.Error:
        raise ValueError from None
    return CsvPreview(
        headers=headers,
        sample=sample,
        rows=total,
        column=request.column,
        blank=blank,
        distinct=len(values),
        top=values.most_common(60),
        numeric=numeric_stats(values),
    )
