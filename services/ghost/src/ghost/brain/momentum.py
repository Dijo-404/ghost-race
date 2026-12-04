import json
import math
from collections.abc import Sequence
from datetime import datetime, timedelta
from pathlib import Path

from ghost.prices import Sample

WINDOW = timedelta(minutes=15)
EXP_LIMIT = 700.0
P_MIN = 1e-4


class MomentumModel:
    name = "momentum"

    def __init__(self, coefficients_path: Path | str) -> None:
        coefficients = json.loads(Path(coefficients_path).read_text())
        self.a = float(coefficients["a"])
        self.b = float(coefficients["b"])

    def predict_p_up(self, samples: Sequence[Sample]) -> float:
        ordered = sorted(samples, key=lambda sample: _ts(sample.ts))
        if not ordered:
            raise ValueError("momentum needs at least 2 samples in the last 15 minutes")
        end = _ts(ordered[-1].ts)
        window = [sample for sample in ordered if _ts(sample.ts) >= end - WINDOW]
        if len(window) < 2:
            raise ValueError("momentum needs at least 2 samples in the last 15 minutes")
        first, last = window[0].price, window[-1].price
        if first <= 0:
            raise ValueError("momentum needs a positive first price")
        x = float((last - first) / first * 10_000)
        z = max(-EXP_LIMIT, min(EXP_LIMIT, self.a + self.b * x))
        p = 1 / (1 + math.exp(-z))
        return min(max(p, P_MIN), 1 - P_MIN)


def _ts(value: str) -> datetime:
    return datetime.fromisoformat(value)
