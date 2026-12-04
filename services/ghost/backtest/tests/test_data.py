from datetime import UTC, datetime

import pytest

from backtest.data import load_rows, move_bps


def write_csv(tmp_path, body: str):
    path = tmp_path / "rows.csv"
    path.write_text("ts,close\n" + body)
    return path


def test_load_rows_sorts_and_converts_to_utc(tmp_path) -> None:
    path = write_csv(
        tmp_path,
        "2026-01-01T00:01:00+00:00,101.5\n2026-01-01T01:00:00+01:00,100\n",
    )
    rows = load_rows(path)
    assert [r.ts for r in rows] == [
        datetime(2026, 1, 1, 0, 0, tzinfo=UTC),
        datetime(2026, 1, 1, 0, 1, tzinfo=UTC),
    ]
    assert [r.close for r in rows] == [100.0, 101.5]


def test_load_rows_rejects_duplicate_timestamp(tmp_path) -> None:
    path = write_csv(tmp_path, "2026-01-01T00:00:00Z,1\n2026-01-01T00:00:00Z,2\n")
    with pytest.raises(ValueError, match="duplicate"):
        load_rows(path)


@pytest.mark.parametrize("close", ["abc", "nan", "0", "-5"])
def test_load_rows_rejects_bad_close(tmp_path, close: str) -> None:
    path = write_csv(tmp_path, f"2026-01-01T00:00:00Z,{close}\n")
    with pytest.raises(ValueError):
        load_rows(path)


def test_load_rows_rejects_naive_timestamp(tmp_path) -> None:
    path = write_csv(tmp_path, "2026-01-01T00:00:00,1\n")
    with pytest.raises(ValueError, match="UTC offset"):
        load_rows(path)


def test_move_bps_rounds_half_away_from_zero() -> None:
    assert move_bps(100.0, 100.03) == 3
    assert move_bps(100.0, 100.04) == 4
    assert move_bps(100.0, 100.035) == 4
    assert move_bps(100.0, 99.965) == -4
    assert move_bps(100.0, 100.0) == 0
