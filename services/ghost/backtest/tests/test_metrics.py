import pytest

from backtest.metrics import score


def test_constant_half_on_even_split_has_brier_quarter() -> None:
    pairs = [(0.5, 1), (0.5, 0)] * 50
    m = score(pairs)
    assert m.n == 100
    assert m.brier == 0.25
    assert m.hit_rate == 0.5
    assert m.calibration[5].n == 100
    assert m.calibration[5].observed_up == 0.5


def test_empty_scores_are_null() -> None:
    m = score([])
    assert (m.n, m.hit_rate, m.brier) == (0, None, None)
    assert all(b.n == 0 and b.observed_up is None for b in m.calibration)


def test_probability_one_lands_in_last_bin() -> None:
    m = score([(1.0, 1), (0.0, 0)])
    assert m.calibration[9].n == 1
    assert m.calibration[0].n == 1
    assert m.hit_rate == 1.0


@pytest.mark.parametrize(("p", "y", "brier"), [(0.9, 0, 0.81), (0.2, 1, 0.64)])
def test_brier_is_squared_error(p: float, y: int, brier: float) -> None:
    assert score([(p, y)]).brier == pytest.approx(brier)
