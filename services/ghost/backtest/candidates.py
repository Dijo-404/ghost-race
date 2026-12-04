import math
from collections.abc import Sequence

from backtest.data import Row, Sample

LEARNING_RATE = 0.1
ITERATIONS = 1000


def _ret(history: Sequence[Row]) -> float:
    return (history[-1].close / history[0].close - 1) * 10_000


def _sigmoid(z: float) -> float:
    if z >= 0:
        return 1 / (1 + math.exp(-z))
    e = math.exp(z)
    return e / (1 + e)


class NaiveCandidate:
    name = "naive"

    def fit(self, train: Sequence[Sample]) -> None:
        if not train:
            raise ValueError("naive fit needs training samples")
        self.p = sum(s.y for s in train) / len(train)

    def predict_p_up(self, history: Sequence[Row]) -> float:
        return self.p


class MomentumCandidate:
    name = "momentum"

    def __init__(self) -> None:
        self.a = 0.0
        self.b = 0.0

    def fit(self, train: Sequence[Sample]) -> None:
        if not train:
            raise ValueError("momentum fit needs training samples")
        xs = [(_ret(s.history), s.y) for s in train]
        scale = max(math.sqrt(sum(r * r for r, _ in xs) / len(xs)), 1.0)
        a = b = 0.0
        for _ in range(ITERATIONS):
            ga = gb = 0.0
            for r, y in xs:
                z = r / scale
                e = _sigmoid(a + b * z) - y
                ga += e
                gb += e * z
            a -= LEARNING_RATE * ga / len(xs)
            b -= LEARNING_RATE * gb / len(xs)
        self.a, self.b = a, b / scale

    def predict_p_up(self, history: Sequence[Row]) -> float:
        return _sigmoid(self.a + self.b * _ret(history))


class AlphaProofCandidate:
    """Stub until #75 lands the real candidate; the harness lists it as skipped."""

    name = "alphaproof"

    def fit(self, train: Sequence[Sample]) -> None:
        raise NotImplementedError("alphaproof candidate is built in #75")

    def predict_p_up(self, history: Sequence[Row]) -> float:
        raise NotImplementedError("alphaproof candidate is built in #75")
