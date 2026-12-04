import json
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

from backtest.candidates import MomentumCandidate
from backtest.data import Row, Sample, move_bps
from backtest.metrics import Metrics, score

DAY = timedelta(days=1)
MINUTE = timedelta(minutes=1)
HORIZON = timedelta(minutes=5)
LOOKBACK = timedelta(minutes=15)
TRAIN_DAYS = 14
WINDOWS = 28
UP_THRESHOLD_BPS = 3


@dataclass(frozen=True)
class WindowResult:
    start: datetime
    end: datetime
    metrics: dict[str, Metrics]


@dataclass(frozen=True)
class BacktestResult:
    pooled: dict[str, Metrics]
    windows: tuple[WindowResult, ...]
    skipped: tuple[str, ...]
    skipped_no_history: int
    coefficients: dict[str, float | str] | None


def run(rows: Sequence[Row], candidates: Sequence) -> BacktestResult:
    if not rows:
        raise ValueError("backtest needs rows")
    first = rows[0].ts
    days = (rows[-1].ts + MINUTE - first) // DAY
    if days < TRAIN_DAYS + WINDOWS:
        raise ValueError(f"need {TRAIN_DAYS + WINDOWS} days of rows, got {days}")

    labeled = _labeled(rows)
    active = list(candidates)
    skipped: list[str] = []
    pooled_pairs: dict[str, list[tuple[float, int]]] = {c.name: [] for c in candidates}
    windows: list[WindowResult] = []
    no_history = 0
    for k in range(WINDOWS):
        tr0 = first + DAY * (days - TRAIN_DAYS - WINDOWS + k)
        te0 = tr0 + DAY * TRAIN_DAYS
        te1 = te0 + DAY
        train = [
            Sample(ts, h, y)
            for ts, y, h in labeled
            if tr0 <= ts and ts + HORIZON < te0 and h is not None
        ]
        test = [
            Sample(ts, h, y)
            for ts, y, h in labeled
            if te0 <= ts and ts + HORIZON < te1 and h is not None
        ]
        no_history += sum(
            1 for ts, _, h in labeled if te0 <= ts and ts + HORIZON < te1 and h is None
        )

        metrics: dict[str, Metrics] = {}
        for c in list(active):
            try:
                c.fit(train)
            except NotImplementedError:
                active.remove(c)
                skipped.append(c.name)
                continue
            pairs = [(c.predict_p_up(s.history), s.y) for s in test]
            pooled_pairs[c.name].extend(pairs)
            metrics[c.name] = score(pairs)
        windows.append(WindowResult(te0, te1, metrics))

    pooled = {name: score(pairs) for name, pairs in pooled_pairs.items() if name not in skipped}
    coefficients = None
    for c in active:
        if isinstance(c, MomentumCandidate):
            coefficients = {"a": c.a, "b": c.b, "window_end": windows[-1].end.isoformat()}
    return BacktestResult(pooled, tuple(windows), tuple(skipped), no_history, coefficients)


def _labeled(rows: Sequence[Row]) -> list[tuple[datetime, int, tuple[Row, ...] | None]]:
    by_ts = {r.ts: r for r in rows}
    out = []
    for r in rows:
        end = by_ts.get(r.ts + HORIZON)
        if end is None:
            continue
        y = int(move_bps(r.close, end.close) > UP_THRESHOLD_BPS)
        history = [by_ts.get(r.ts - LOOKBACK + MINUTE * i) for i in range(LOOKBACK // MINUTE + 1)]
        out.append((r.ts, y, None if None in history else tuple(history)))
    return out


def write_coefficients(path: str | Path, result: BacktestResult) -> None:
    if result.coefficients is None:
        raise ValueError("result has no momentum fit")
    Path(path).write_text(json.dumps(result.coefficients, sort_keys=True, indent=2) + "\n")
