import csv
import math
from dataclasses import dataclass
from datetime import UTC, datetime
from fractions import Fraction
from pathlib import Path


@dataclass(frozen=True)
class Row:
    ts: datetime
    close: float


@dataclass(frozen=True)
class Sample:
    ts: datetime
    history: tuple[Row, ...]
    y: int


def load_rows(path: str | Path) -> list[Row]:
    with open(path, newline="") as f:
        rows = [_row(rec) for rec in csv.DictReader(f)]
    rows.sort(key=lambda r: r.ts)
    for a, b in zip(rows, rows[1:], strict=False):
        if a.ts == b.ts:
            raise ValueError(f"duplicate timestamp: {a.ts.isoformat()}")
    return rows


def _row(rec: dict[str, str]) -> Row:
    try:
        ts = datetime.fromisoformat(rec["ts"])
    except ValueError:
        raise ValueError(f"invalid timestamp: {rec['ts']!r}") from None
    if ts.tzinfo is None:
        raise ValueError(f"timestamp has no UTC offset: {rec['ts']!r}")
    try:
        close = float(rec["close"])
    except ValueError:
        raise ValueError(f"non-numeric close: {rec['close']!r}") from None
    if not math.isfinite(close) or close <= 0:
        raise ValueError(f"close must be a positive finite number: {rec['close']!r}")
    return Row(ts.astimezone(UTC), close)


def move_bps(open_price: float, close_price: float) -> int:
    """Exact move in basis points, rounded half away from zero."""
    o = Fraction(str(open_price))
    x = (Fraction(str(close_price)) - o) * 10000 / o
    n = math.floor(abs(x) + Fraction(1, 2))
    return n if x >= 0 else -n
