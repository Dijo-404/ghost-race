from collections.abc import Sequence
from dataclasses import dataclass

BINS = 10


@dataclass(frozen=True)
class Bin:
    n: int
    mean_p: float | None
    observed_up: float | None


@dataclass(frozen=True)
class Metrics:
    n: int
    hit_rate: float | None
    brier: float | None
    calibration: tuple[Bin, ...]


def score(pairs: Sequence[tuple[float, int]]) -> Metrics:
    counts = [0] * BINS
    sum_p = [0.0] * BINS
    ups = [0] * BINS
    hits = 0
    brier = 0.0
    for p, y in pairs:
        hits += (p >= 0.5) == bool(y)
        brier += (p - y) ** 2
        i = min(int(p * BINS), BINS - 1)
        counts[i] += 1
        sum_p[i] += p
        ups[i] += y
    bins = tuple(
        Bin(c, sp / c, u / c) if c else Bin(0, None, None)
        for c, sp, u in zip(counts, sum_p, ups, strict=True)
    )
    n = len(pairs)
    if not n:
        return Metrics(0, None, None, bins)
    return Metrics(n, hits / n, brier / n, bins)
