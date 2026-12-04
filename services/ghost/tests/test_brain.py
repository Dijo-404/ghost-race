import json
from collections.abc import Callable
from decimal import Decimal
from pathlib import Path
from typing import Annotated

import httpx
import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from ghost.brain.base import Model
from ghost.brain.momentum import MomentumModel
from ghost.brain.plan import build_plan
from ghost.config import Settings
from ghost.prices import FakePriceClient, PriceClient, PricesUnavailable, Sample, get_prices


def sample(minute: int, price: str, second: int = 0) -> Sample:
    return Sample(
        ts=f"2026-12-05T{10 + minute // 60:02d}:{minute % 60:02d}:{second:02d}Z",
        price=Decimal(price),
        quote_id=f"q{minute}-{second}",
    )


def rising() -> list[Sample]:
    return [sample(m, str(3400 + m)) for m in range(0, 61)]


def falling() -> list[Sample]:
    return [sample(m, str(3400 - m)) for m in range(0, 61)]


def coefficients(tmp_path: Path, a: float, b: float) -> Path:
    path = tmp_path / "coefficients.json"
    path.write_text(json.dumps({"a": a, "b": b}))
    return path


def price_payload(rows: list[Sample]) -> dict:
    return {
        "pair": "WETH/USDC",
        "samples": [{"ts": s.ts, "price": str(s.price), "quoteId": s.quote_id} for s in rows],
    }


def client_with(
    handler: Callable[[httpx.Request], httpx.Response],
    clock: Callable[[], float] = lambda: 0.0,
) -> tuple[PriceClient, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def wrapped(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    http = httpx.Client(transport=httpx.MockTransport(wrapped))
    return PriceClient("http://settle", "tok", http=http, clock=clock, sleep=lambda _: None), seen


def test_build_plan_directions_at_thresholds() -> None:
    assert build_plan(0.55, max_swap_usd=5)["dir"] == "UP"
    assert build_plan(0.45, max_swap_usd=5)["dir"] == "DOWN"
    assert build_plan(0.5, max_swap_usd=5)["dir"] == "FLAT"
    assert build_plan(0.0125, max_swap_usd=5)["dir"] == "DOWN"


def test_build_plan_flat_has_zero_size() -> None:
    assert build_plan(0.5, max_swap_usd=5)["sizeUsd"] == 0


def test_build_plan_size_scales_with_confidence() -> None:
    assert build_plan(0.55, max_swap_usd=5)["sizeUsd"] == 0.5
    assert build_plan(0.0, max_swap_usd=5)["sizeUsd"] == 5.0


def test_build_plan_caps_slippage_as_int() -> None:
    plan = build_plan(0.3, max_swap_usd=5, max_slip_bps=500)
    assert plan["maxSlipBps"] == 100
    assert type(plan["maxSlipBps"]) is int


def test_build_plan_floors_negative_slippage() -> None:
    assert build_plan(0.3, max_swap_usd=5, max_slip_bps=-7)["maxSlipBps"] == 0


def test_build_plan_has_exact_contract_keys_and_ranges() -> None:
    plan = build_plan(0.61234, max_swap_usd=5)
    assert set(plan) == {"dir", "pUp", "sizeUsd", "maxSlipBps"}
    assert plan == {"dir": "UP", "pUp": 0.6123, "sizeUsd": 1.12, "maxSlipBps": 50}
    assert 0 <= plan["pUp"] <= 1 and plan["sizeUsd"] >= 0


@pytest.mark.parametrize("p_up", [-0.1, 1.1, float("nan")])
def test_build_plan_rejects_p_up_out_of_range(p_up: float) -> None:
    with pytest.raises(ValueError):
        build_plan(p_up, max_swap_usd=5)


@pytest.mark.parametrize("max_swap", [-5.0, float("nan"), float("inf")])
def test_build_plan_rejects_bad_max_swap(max_swap: float) -> None:
    with pytest.raises(ValueError):
        build_plan(0.9, max_swap_usd=max_swap)


@pytest.mark.parametrize(
    "price", ["Infinity", "-Infinity", "NaN", "-5", "0", "abc", True, 3412.55]
)
def test_price_client_rejects_bad_price(price: object) -> None:
    row = {"ts": "2026-12-05T10:00:00Z", "price": price, "quoteId": "q1"}
    client, seen = client_with(lambda _: httpx.Response(200, json={"samples": [row]}))
    with pytest.raises(PricesUnavailable):
        client.latest()
    assert len(seen) == 1


@pytest.mark.parametrize("field", ["ts", "quoteId"])
def test_price_client_rejects_non_string_ids(field: str) -> None:
    row = {"ts": "2026-12-05T10:00:00Z", "price": "3400", "quoteId": "q1"}
    row[field] = 7
    client, _ = client_with(lambda _: httpx.Response(200, json={"samples": [row]}))
    with pytest.raises(PricesUnavailable):
        client.latest()


def test_momentum_rising_series_is_above_half(tmp_path: Path) -> None:
    model = MomentumModel(coefficients(tmp_path, a=0.0, b=0.1))
    assert model.predict_p_up(rising()) > 0.5


def test_momentum_falling_series_is_below_half(tmp_path: Path) -> None:
    model = MomentumModel(coefficients(tmp_path, a=0.0, b=0.1))
    assert model.predict_p_up(falling()) < 0.5


def test_momentum_clamps_away_from_zero_and_one(tmp_path: Path) -> None:
    model = MomentumModel(coefficients(tmp_path, a=0.0, b=1e6))
    up = [sample(0, "3400"), sample(15, "3434")]
    down = [sample(0, "3434"), sample(15, "3400")]
    assert model.predict_p_up(up) == 0.9999
    assert model.predict_p_up(down) == 0.0001


def test_momentum_uses_only_last_fifteen_minutes(tmp_path: Path) -> None:
    model = MomentumModel(coefficients(tmp_path, a=0.0, b=0.1))
    old_spike = [sample(0, "100"), sample(20, "3400"), sample(30, "3400"), sample(35, "3400")]
    assert model.predict_p_up(old_spike) == 0.5


def test_momentum_needs_two_samples_in_window(tmp_path: Path) -> None:
    model = MomentumModel(coefficients(tmp_path, a=0.0, b=0.1))
    with pytest.raises(ValueError):
        model.predict_p_up([sample(0, "3400"), sample(30, "3410")])


def test_momentum_satisfies_model_protocol(tmp_path: Path) -> None:
    model: Model = MomentumModel(coefficients(tmp_path, a=0.0, b=0.1))
    assert model.name == "momentum"


def test_shipped_coefficients_file_is_valid() -> None:
    model = MomentumModel(Path(__file__).parents[1] / "src/ghost/brain/coefficients.json")
    assert model.predict_p_up(rising()) == 0.5


def test_price_client_returns_samples_oldest_first() -> None:
    rows = list(reversed(rising()[:3]))
    client, seen = client_with(lambda _: httpx.Response(200, json=price_payload(rows)))
    samples = client.latest(minutes=60)
    assert [s.ts for s in samples] == sorted(s.ts for s in rows)
    assert samples[0].price == Decimal("3400")
    assert seen[0].headers["x-internal-token"] == "tok"
    assert seen[0].url.params["minutes"] == "60"


def test_price_client_retries_a_500_then_succeeds() -> None:
    responses = iter([httpx.Response(500), httpx.Response(200, json=price_payload(rising()))])
    client, seen = client_with(lambda _: next(responses))
    assert len(client.latest()) == 61
    assert len(seen) == 2


def test_price_client_retries_transport_errors() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if len(seen) == 1:
            raise httpx.ConnectError("refused", request=request)
        return httpx.Response(200, json=price_payload(rising()))

    client, seen = client_with(handler)
    assert len(client.latest()) == 61
    assert len(seen) == 2


def test_price_client_gives_up_after_three_server_errors() -> None:
    client, seen = client_with(lambda _: httpx.Response(500))
    with pytest.raises(PricesUnavailable):
        client.latest()
    assert len(seen) == 3


def test_price_client_fails_at_once_on_401() -> None:
    client, seen = client_with(lambda _: httpx.Response(401))
    with pytest.raises(PricesUnavailable):
        client.latest()
    assert len(seen) == 1


def test_price_client_rejects_malformed_body() -> None:
    client, seen = client_with(lambda _: httpx.Response(200, json={"nope": []}))
    with pytest.raises(PricesUnavailable):
        client.latest()
    assert len(seen) == 1


def test_price_client_caches_for_ten_seconds() -> None:
    now = [0.0]
    client, seen = client_with(
        lambda _: httpx.Response(200, json=price_payload(rising())), clock=lambda: now[0]
    )
    client.latest()
    now[0] = 9.9
    client.latest()
    assert len(seen) == 1
    now[0] = 10.0
    client.latest()
    assert len(seen) == 2


def test_fake_price_client_matches_latest_signature() -> None:
    assert FakePriceClient(rising()).latest(minutes=60) == rising()


def test_get_prices_builds_client_from_settings() -> None:
    settings = Settings(_env_file=None, settlement_url="http://settle:8002", internal_token="x")
    client = get_prices(settings)
    assert isinstance(client, PriceClient)
    assert client._url == "http://settle:8002/internal/prices"
    assert get_prices(settings) is client


def test_get_prices_is_a_fastapi_dependency() -> None:
    app = FastAPI()

    @app.get("/probe")
    def probe(client: Annotated[PriceClient, Depends(get_prices)]) -> dict:
        return {"ok": isinstance(client, PriceClient)}

    assert TestClient(app).get("/probe").json() == {"ok": True}
