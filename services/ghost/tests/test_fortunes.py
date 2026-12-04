from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import httpx
import pytest
from fastapi.testclient import TestClient

from ghost.app import create_app
from ghost.config import Settings, get_settings
from ghost.db import init_schema, make_engine
from ghost.hcs import FakeHcs, get_publisher
from ghost.prices import FakePriceClient, Sample, get_prices
from ghost.routes.fortunes import get_claim_builder
from ghost.routes.rounds import get_model, get_now
from ghost.seal import commitment_of
from ghost.vault import Vault, get_vault

FORTUNE = "f-1a2b3c4d"
TOKEN = "tok"
AUTH = {"x-internal-token": TOKEN}
COMMITS = "0.0.5"
ENS = "moth.test.eth"
NOW = datetime(2026, 12, 5, 10, 7, 31, tzinfo=UTC)
STAMP = "%Y-%m-%dT%H:%M:%SZ"
CLAIM_TEXT = "FAKE CLAIM TEXT"


class FlakyHcs(FakeHcs):
    def __init__(self) -> None:
        super().__init__()
        self.fail_next = False

    def publish(self, topic_id, body):
        if self.fail_next:
            self.fail_next = False
            raise RuntimeError("hcs down")
        return super().publish(topic_id, body)


class Clock:
    def __init__(self) -> None:
        self.now = NOW


class FakeModel:
    def __init__(self, p_up: float) -> None:
        self.p_up = p_up

    def predict_p_up(self, samples) -> float:
        return self.p_up


def fake_claim(price, p_up, horizon_seconds, now, index=0, use_llm=False) -> dict:
    deadline = (now + timedelta(seconds=horizon_seconds)).strftime(STAMP)
    cmp = "gt" if p_up >= 0.5 else "lt"
    return {
        "asset": "ETH",
        "cmp": cmp,
        "threshold": "3400.00",
        "deadline": deadline,
        "text": CLAIM_TEXT,
    }


@dataclass
class Rig:
    client: TestClient
    vault: Vault
    hcs: FlakyHcs
    clock: Clock
    prices: FakePriceClient


@pytest.fixture
def settings() -> Settings:
    return Settings(
        _env_file=None,
        internal_token=TOKEN,
        topic_commits=COMMITS,
        ens_name=ENS,
    )


@pytest.fixture
def make_rig(settings: Settings):
    def build(
        p_up: float = 0.7,
        paused: bool = False,
        real_claim: bool = False,
        samples: list[Sample] | None = None,
    ) -> Rig:
        engine = make_engine("sqlite:///:memory:")
        init_schema(engine)
        vault, hcs, clock = Vault(engine), FlakyHcs(), Clock()
        prices = FakePriceClient(
            samples
            or [
                Sample("2026-12-05T10:05:00Z", Decimal("3400.00"), "q1"),
                Sample("2026-12-05T10:07:00Z", Decimal("3412.55"), "q2"),
            ]
        )
        cfg = settings.model_copy(update={"ghost_paused": paused})
        app = create_app()
        app.dependency_overrides[get_settings] = lambda: cfg
        app.dependency_overrides[get_vault] = lambda: vault
        app.dependency_overrides[get_publisher] = lambda: hcs
        app.dependency_overrides[get_model] = lambda: FakeModel(p_up)
        if not real_claim:
            app.dependency_overrides[get_claim_builder] = lambda: fake_claim
        app.dependency_overrides[get_now] = lambda: clock.now
        app.dependency_overrides[get_prices] = lambda: prices
        return Rig(TestClient(app), vault, hcs, clock, prices)

    return build


@pytest.fixture
def rig(make_rig) -> Rig:
    return make_rig()


def seal_body(**over) -> dict:
    base = {
        "id": FORTUNE,
        "buyer": "0.0.123456",
        "paymentTx": "0.0.123456@1764929110.000000000",
        "horizonSeconds": 86400,
    }
    base.update(over)
    return base


def seal(rig: Rig, payload: dict | None = None, headers: dict | None = None) -> httpx.Response:
    sent = AUTH if headers is None else headers
    return rig.client.post("/fortunes", json=payload or seal_body(), headers=sent)


def reveal(rig: Rig, fortune: str = FORTUNE, headers: dict | None = None) -> httpx.Response:
    sent = AUTH if headers is None else headers
    return rig.client.post(f"/fortunes/{fortune}/reveal", headers=sent)


def commit_bodies(hcs: FakeHcs) -> list[dict]:
    return [m.body for m in hcs.messages(COMMITS) if m.body["type"] == "commit"]


def reveal_bodies(hcs: FakeHcs) -> list[dict]:
    return [m.body for m in hcs.messages(COMMITS) if m.body["type"] == "reveal"]


def test_paused_returns_423_without_vault_or_publish(make_rig) -> None:
    rig = make_rig(paused=True)
    response = seal(rig)
    assert response.status_code == 423
    assert response.json()["error"]["code"] == "GHOST_PAUSED"
    assert rig.vault.get(FORTUNE) is None
    assert rig.hcs.messages(COMMITS) == []


def test_same_id_twice_returns_same_body_and_publishes_once(rig: Rig) -> None:
    first = seal(rig)
    second = seal(rig)
    assert first.status_code == second.status_code == 200
    assert first.json() == second.json()
    assert len(commit_bodies(rig.hcs)) == 1


def test_failed_publish_leaves_row_without_commit_then_republishes(rig: Rig) -> None:
    rig.hcs.fail_next = True
    failed = seal(rig)
    assert failed.status_code == 503
    assert failed.json()["error"]["code"] == "UPSTREAM_UNAVAILABLE"
    assert rig.vault.get(FORTUNE).commit_seq is None
    assert commit_bodies(rig.hcs) == []

    recovered = seal(rig)
    assert recovered.status_code == 200
    body = recovered.json()
    assert body["sequence"] == rig.vault.get(FORTUNE).commit_seq
    assert len(commit_bodies(rig.hcs)) == 1
    assert body["commitment"] == commit_bodies(rig.hcs)[0]["commitment"]


@pytest.mark.parametrize("p_up", [0.0, 1.0])
def test_extreme_p_up_seals_real_claim_and_reveal_verifies(make_rig, p_up: float) -> None:
    rig = make_rig(p_up=p_up, real_claim=True)
    response = seal(rig)
    assert response.status_code == 200
    assert response.json()["deadline"] == (NOW + timedelta(seconds=86400)).strftime(STAMP)
    commits = commit_bodies(rig.hcs)
    assert len(commits) == 1
    rig.clock.now = NOW + timedelta(seconds=86400)
    revealed = reveal(rig).json()
    assert commitment_of(revealed["plan"], revealed["salt"]) == commits[0]["commitment"]


def test_nonpositive_price_is_503_and_writes_nothing(make_rig) -> None:
    rig = make_rig(
        real_claim=True,
        samples=[
            Sample("2026-12-05T10:05:00Z", Decimal("3400.00"), "q1"),
            Sample("2026-12-05T10:07:00Z", Decimal("0"), "q2"),
        ],
    )
    response = seal(rig)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "UPSTREAM_UNAVAILABLE"
    assert rig.vault.get(FORTUNE) is None
    assert rig.hcs.messages(COMMITS) == []


def test_retry_after_deadline_is_503_and_publishes_nothing(make_rig) -> None:
    rig = make_rig(real_claim=True)
    rig.hcs.fail_next = True
    assert seal(rig, seal_body(horizonSeconds=600)).status_code == 503
    rig.clock.now = NOW + timedelta(seconds=900)
    response = seal(rig, seal_body(horizonSeconds=600))
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "UPSTREAM_UNAVAILABLE"
    assert rig.vault.get(FORTUNE).commit_seq is None
    assert commit_bodies(rig.hcs) == []


def test_retry_before_deadline_republishes_original_window(make_rig) -> None:
    rig = make_rig(real_claim=True)
    rig.hcs.fail_next = True
    assert seal(rig, seal_body(horizonSeconds=600)).status_code == 503
    rig.clock.now = NOW + timedelta(seconds=300)
    response = seal(rig, seal_body(horizonSeconds=600))
    assert response.status_code == 200
    commit = commit_bodies(rig.hcs)[0]
    assert commit["opensAt"] == NOW.strftime(STAMP)
    assert commit["closesAt"] == response.json()["deadline"]
    opens = datetime.strptime(commit["opensAt"], STAMP)
    closes = datetime.strptime(commit["closesAt"], STAMP)
    assert closes - opens == timedelta(seconds=600)


def test_response_hides_claim_and_salt(rig: Rig) -> None:
    response = seal(rig)
    assert response.status_code == 200
    text = response.text
    salt = rig.vault.get(FORTUNE).salt
    for hidden in (CLAIM_TEXT, "ETH", "3400.00", "text", "threshold", "asset", salt):
        assert hidden not in text


@pytest.mark.parametrize("horizon", [600, 86400])
def test_deadline_is_opens_plus_horizon(make_rig, horizon: int) -> None:
    rig = make_rig(real_claim=True)
    response = seal(rig, seal_body(horizonSeconds=horizon))
    assert response.status_code == 200
    assert response.json()["deadline"] == (NOW + timedelta(seconds=horizon)).strftime(STAMP)
    commit = commit_bodies(rig.hcs)[0]
    assert commit["opensAt"] == NOW.strftime(STAMP)
    assert commit["closesAt"] == response.json()["deadline"]


@pytest.mark.parametrize("horizon", [3600, 0, -600])
def test_other_horizon_is_422_without_publish(rig: Rig, horizon: int) -> None:
    response = seal(rig, seal_body(horizonSeconds=horizon))
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"
    assert rig.hcs.messages(COMMITS) == []


@pytest.mark.parametrize("bad_id", ["f-1A2B3C4D", "f-1a2b3c4", "r-1a2b3c4d", "f-1a2b3c4d\n"])
def test_bad_fortune_id_is_422(rig: Rig, bad_id: str) -> None:
    assert seal(rig, seal_body(id=bad_id)).status_code == 422
    assert rig.hcs.messages(COMMITS) == []


def test_commit_matches_commitment_of_plan_and_salt(rig: Rig) -> None:
    seal(rig)
    rig.clock.now = NOW + timedelta(seconds=86400)
    response = reveal(rig)
    assert response.status_code == 200
    body = response.json()
    assert commitment_of(body["plan"], body["salt"]) == commit_bodies(rig.hcs)[0]["commitment"]


def test_reveal_before_deadline_is_425_and_publishes_nothing(rig: Rig) -> None:
    seal(rig)
    rig.clock.now = NOW + timedelta(seconds=86399)
    response = reveal(rig)
    assert response.status_code == 425
    assert response.json()["error"]["code"] == "TOO_EARLY"
    assert reveal_bodies(rig.hcs) == []


def test_reveal_at_deadline_publishes_plan_and_salt(rig: Rig) -> None:
    seal(rig)
    rig.clock.now = NOW + timedelta(seconds=86400)
    response = reveal(rig)
    assert response.status_code == 200
    body = response.json()
    stored = rig.vault.get(FORTUNE)
    assert body["id"] == FORTUNE
    assert body["plan"]["text"] == CLAIM_TEXT
    assert body["salt"] == stored.salt
    assert body["sequence"] == stored.reveal_seq
    assert set(body) == {"id", "plan", "salt", "sequence", "consensusTimestamp"}
    assert reveal_bodies(rig.hcs) == [
        {
            "v": 1,
            "type": "reveal",
            "game": "fortune",
            "id": FORTUNE,
            "plan": body["plan"],
            "salt": stored.salt,
        }
    ]


def test_reveal_twice_publishes_once(rig: Rig) -> None:
    seal(rig)
    rig.clock.now = NOW + timedelta(seconds=86400)
    first = reveal(rig)
    second = reveal(rig)
    assert first.status_code == second.status_code == 200
    assert first.json() == second.json()
    assert len(reveal_bodies(rig.hcs)) == 1


def test_reveal_unknown_fortune_is_404(rig: Rig) -> None:
    response = reveal(rig, "f-00000000")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "FORTUNE_NOT_FOUND"


def test_reveal_before_commit_is_409_and_publishes_nothing(rig: Rig) -> None:
    rig.hcs.fail_next = True
    seal(rig)
    rig.clock.now = NOW + timedelta(seconds=86400)
    response = reveal(rig)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "COMMIT_PENDING"
    assert reveal_bodies(rig.hcs) == []


@pytest.mark.parametrize("route", ["seal", "reveal"])
def test_missing_or_wrong_token_is_401(rig: Rig, route: str) -> None:
    for headers in ({}, {"x-internal-token": "nope"}):
        if route == "seal":
            response = seal(rig, headers=headers)
        else:
            response = reveal(rig, headers=headers)
        assert response.status_code == 401
    assert rig.hcs.messages(COMMITS) == []
