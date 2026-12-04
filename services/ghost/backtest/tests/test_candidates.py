from datetime import UTC, datetime, timedelta

import pytest

from backtest.candidates import AlphaProofCandidate, MomentumCandidate, NaiveCandidate
from backtest.data import Row, Sample

T0 = datetime(2026, 1, 1, tzinfo=UTC)


def sample(i: int, close0: float, close1: float, y: int) -> Sample:
    history = (Row(T0 + timedelta(minutes=i), close0), Row(T0 + timedelta(minutes=i + 15), close1))
    return Sample(history[-1].ts, history, y)


def test_naive_predicts_training_base_rate() -> None:
    train = [sample(i, 1, 1, 1 if i < 3 else 0) for i in range(4)]
    c = NaiveCandidate()
    c.fit(train)
    assert c.predict_p_up(train[0].history) == 0.75


def test_momentum_learns_positive_slope_from_trend() -> None:
    train = []
    for i in range(200):
        up = i % 2 == 0
        train.append(sample(i, 100.0, 101.0 if up else 99.0, 1 if up else 0))
    c = MomentumCandidate()
    c.fit(train)
    assert c.b > 0
    up_hist = train[0].history
    down_hist = train[1].history
    assert 0 < c.predict_p_up(down_hist) < c.predict_p_up(up_hist) < 1


@pytest.mark.xfail(strict=True, reason="raw 1e-3 returns leave fit flat (#17)")
def test_momentum_spread_at_realistic_return_scale() -> None:
    train = [
        sample(i, 100.0, 100.1 if i % 2 == 0 else 99.9, 1 if i % 2 == 0 else 0) for i in range(200)
    ]
    c = MomentumCandidate()
    c.fit(train)
    assert c.predict_p_up(train[0].history) - c.predict_p_up(train[1].history) > 0.05


def test_momentum_fit_is_deterministic() -> None:
    train = [sample(i, 100.0, 100.0 + (i % 5) * 0.1, i % 3 == 0) for i in range(60)]
    a, b = MomentumCandidate(), MomentumCandidate()
    a.fit(train)
    b.fit(train)
    assert (a.a, a.b) == (b.a, b.b)


@pytest.mark.parametrize("cls", [NaiveCandidate, MomentumCandidate])
def test_empty_train_raises(cls) -> None:
    with pytest.raises(ValueError):
        cls().fit([])


def test_alphaproof_stub_raises() -> None:
    with pytest.raises(NotImplementedError):
        AlphaProofCandidate().fit([])
