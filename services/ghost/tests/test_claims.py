import math
from dataclasses import FrozenInstanceError, asdict
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from statistics import NormalDist

import pytest

from ghost.fortune import jokes
from ghost.fortune.claim import DAILY_VOL, build_claim, build_core

NOW = datetime(2026, 12, 5, 10, 0, 0, tzinfo=UTC)
PRICE = Decimal("3400.00")


def test_high_p_up_is_gt_below_price():
    core = build_core(PRICE, 0.7, 86400, NOW)
    assert core.cmp == "gt"
    assert Decimal(core.threshold) < PRICE


def test_low_p_up_is_lt_above_price():
    core = build_core(PRICE, 0.3, 86400, NOW)
    assert core.cmp == "lt"
    assert Decimal(core.threshold) > PRICE


@pytest.mark.parametrize("p_up", [0.1, 0.3, 0.45, 0.6, 0.85])
def test_claim_probability_matches_stated(p_up):
    horizon = 86400
    core = build_core(PRICE, p_up, horizon, NOW)
    sigma = DAILY_VOL * math.sqrt(horizon / 86400)
    log_move = math.log(Decimal(core.threshold) / PRICE)
    p_above = 1 - NormalDist(0, sigma).cdf(log_move)
    prob = p_above if core.cmp == "gt" else 1 - p_above
    claimed = p_up if core.cmp == "gt" else 1 - p_up
    assert abs(prob - claimed) <= 0.01


@pytest.mark.parametrize("p_up, cmp", [(0.0, "lt"), (1.0, "gt"), (1.0000001, "gt"), (-0.5, "lt")])
def test_out_of_range_p_up_does_not_raise(p_up, cmp):
    core = build_core(PRICE, p_up, 86400, NOW)
    assert core.cmp == cmp
    assert math.isfinite(float(core.threshold))


@pytest.mark.parametrize("horizon", [600, 86400])
def test_deadline_is_now_plus_horizon(horizon):
    core = build_core(PRICE, 0.5, horizon, NOW)
    assert core.deadline == (NOW + timedelta(seconds=horizon)).strftime("%Y-%m-%dT%H:%M:%SZ")


@pytest.mark.parametrize("horizon", [0, 3600, 86401, -600])
def test_other_horizon_raises(horizon):
    with pytest.raises(ValueError):
        build_core(PRICE, 0.5, horizon, NOW)


@pytest.mark.parametrize("p_up", [math.nan, math.inf])
def test_non_finite_p_up_raises(p_up):
    with pytest.raises(ValueError):
        build_core(PRICE, p_up, 86400, NOW)


def test_naive_now_and_bad_price_raise():
    with pytest.raises(ValueError):
        build_core(PRICE, 0.5, 86400, NOW.replace(tzinfo=None))
    with pytest.raises(ValueError):
        build_core(Decimal("0"), 0.5, 86400, NOW)


def test_core_is_frozen():
    core = build_core(PRICE, 0.5, 86400, NOW)
    with pytest.raises(FrozenInstanceError):
        core.threshold = "1.00"


@pytest.mark.parametrize("index", range(len(jokes.TEMPLATES)))
def test_core_same_for_every_joke(index):
    expected = asdict(build_core(PRICE, 0.7, 86400, NOW))
    claim = build_claim(PRICE, 0.7, 86400, NOW, index=index)
    assert {k: claim[k] for k in expected} == expected


def test_core_same_when_llm_raises(monkeypatch):
    def boom(core):
        raise RuntimeError("model down")

    monkeypatch.setattr(jokes, "llm_text", boom)
    expected = asdict(build_core(PRICE, 0.7, 86400, NOW))
    claim = build_claim(PRICE, 0.7, 86400, NOW, use_llm=True)
    assert {k: claim[k] for k in expected} == expected
    assert claim["text"] == jokes.template_text(build_core(PRICE, 0.7, 86400, NOW), 0)


def test_llm_text_without_threshold_falls_back(monkeypatch):
    monkeypatch.setattr(jokes, "llm_text", lambda core: "no numbers here")
    claim = build_claim(PRICE, 0.7, 86400, NOW, use_llm=True)
    assert claim["threshold"] in claim["text"]


def test_llm_text_used_when_valid(monkeypatch):
    monkeypatch.setattr(jokes, "llm_text", lambda core: f"Spooky: ETH under {core.threshold}.")
    claim = build_claim(PRICE, 0.7, 86400, NOW, use_llm=True)
    assert claim["text"].startswith("Spooky")


def test_llm_not_called_without_flag(monkeypatch):
    def fail(core):
        raise AssertionError("llm must not run")

    monkeypatch.setattr(jokes, "llm_text", fail)
    assert build_claim(PRICE, 0.7, 86400, NOW)["text"]


@pytest.mark.parametrize("index", range(-2, 6))
def test_text_contains_threshold_verbatim(index):
    claim = build_claim(PRICE, 0.3, 600, NOW, index=index)
    assert claim["threshold"] in claim["text"]
    assert set(claim) == {"asset", "cmp", "threshold", "deadline", "text"}
    assert claim["asset"] == "ETH"
