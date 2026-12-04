from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from backtest.candidates import AlphaProofCandidate, MomentumCandidate, NaiveCandidate
from backtest.data import Row, load_rows
from backtest.harness import HORIZON, _labeled, run, write_coefficients

T0 = datetime(2026, 1, 1, tzinfo=UTC)
SAMPLE = Path(__file__).parents[1] / "data" / "sample.csv"


def make_rows(days: float, price=lambda i: 100 + (i % 11) * 0.02) -> list[Row]:
    minutes = int(days * 1440)
    return [Row(T0 + timedelta(minutes=i), price(i)) for i in range(minutes)]


class Spy:
    name = "spy"

    def __init__(self) -> None:
        self.log: list[dict[str, list[datetime]]] = []

    def fit(self, train) -> None:
        self.log.append({"train": [s.ts for s in train], "test": []})

    def predict_p_up(self, history) -> float:
        self.log[-1]["test"].append(history[-1].ts)
        return 0.5


def test_fewer_than_42_days_raises() -> None:
    with pytest.raises(ValueError):
        run(make_rows(41), [NaiveCandidate()])


def test_labels_use_strict_threshold() -> None:
    rows = [Row(T0, 100.0), Row(T0 + HORIZON, 100.03), Row(T0 + timedelta(minutes=1), 100.0)]
    rows.append(Row(T0 + timedelta(minutes=1) + HORIZON, 100.04))
    labels = {ts: y for ts, y, _ in _labeled(rows)}
    assert labels[T0] == 0
    assert labels[T0 + timedelta(minutes=1)] == 1


def test_windows_score_only_labels_inside_test_window() -> None:
    spy = Spy()
    result = run(make_rows(42), [spy])
    assert len(result.windows) == 28
    per_window = 1440 - 5
    for k, w in enumerate(result.windows):
        train_ts, test_ts = spy.log[k]["train"], spy.log[k]["test"]
        tr0 = T0 + timedelta(days=k)
        te0 = tr0 + timedelta(days=14)
        te1 = te0 + timedelta(days=1)
        assert w.start == te0 and w.end == te1
        assert len(train_ts) == 14 * 1440 - 5 - (15 if k == 0 else 0)
        assert min(train_ts) >= tr0 and max(train_ts) + HORIZON < te0
        assert len(test_ts) == per_window
        assert min(test_ts) >= te0 and max(test_ts) + HORIZON < te1
        assert w.metrics["spy"].n == per_window
    assert result.pooled["spy"].n == 28 * per_window


def test_alphaproof_is_skipped_and_others_still_scored() -> None:
    result = run(make_rows(42), [NaiveCandidate(), AlphaProofCandidate()])
    assert result.skipped == ("alphaproof",)
    assert set(result.pooled) == {"naive"}
    assert result.pooled["naive"].n > 0
    assert "alphaproof" not in result.windows[0].metrics


def test_missing_history_row_counts_as_skipped() -> None:
    rows = make_rows(42)
    gap = T0 + timedelta(days=20, hours=3)
    rows = [r for r in rows if r.ts != gap]
    result = run(rows, [NaiveCandidate()])
    assert result.skipped_no_history == 15


def test_no_coefficients_without_momentum() -> None:
    result = run(make_rows(42), [NaiveCandidate()])
    assert result.coefficients is None
    with pytest.raises(ValueError):
        write_coefficients("unused.json", result)


def test_sample_run_is_repeatable_and_coefficients_identical(tmp_path) -> None:
    rows = load_rows(SAMPLE)
    first = run(rows, [NaiveCandidate(), MomentumCandidate(), AlphaProofCandidate()])
    second = run(rows, [NaiveCandidate(), MomentumCandidate(), AlphaProofCandidate()])
    assert first == second
    assert first.skipped == ("alphaproof",)
    assert list(first.coefficients) == ["a", "b", "window_end"]
    assert first.coefficients["window_end"] == "2026-02-12T00:00:00+00:00"
    write_coefficients(tmp_path / "a.json", first)
    write_coefficients(tmp_path / "b.json", second)
    assert (tmp_path / "a.json").read_bytes() == (tmp_path / "b.json").read_bytes()
