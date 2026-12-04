import json
import threading
from datetime import UTC, datetime
from decimal import Decimal

import httpx
import pytest
from fastapi.testclient import TestClient

from ghost.app import create_app
from ghost.config import Settings, get_settings
from ghost.db import init_schema, make_engine
from ghost.hcs import FakeHcs, HcsError, get_publisher
from ghost.prices import FakePriceClient, Sample, get_prices
from ghost.routes import rounds
from ghost.routes.rounds import get_model, get_now
from ghost.seal import commitment_of
from ghost.swap import SwapClient, SwapResult, get_swap_client
from ghost.vault import SecretRecord, Vault, get_vault

ROUND = "r-2026-12-05T10:05Z"
OPENS = "2026-12-05T10:05:00Z"
CLOSES = "2026-12-05T10:10:00Z"
TOPIC = "0.0.5"
TOKEN = "tok"
AUTH = {"x-internal-token": TOKEN}
BEFORE_OPEN = datetime(2026, 12, 5, 10, 0, tzinfo=UTC)
AFTER_CLOSE = datetime(2026, 12, 5, 10, 11, tzinfo=UTC)
BEFORE_CLOSE = datetime(2026, 12, 5, 10, 9, tzinfo=UTC)
REVEAL_KEYS = {"id", "plan", "salt", "swapTx", "swapError", "sequence", "consensusTimestamp"}


class FlakyHcs(FakeHcs):
    def __init__(self) -> None:
        super().__init__()
        self.fail_next = False
        self.hold: threading.Event | None = None
        self.before_publish = None
        self.publishes = 0

    def publish(self, topic_id, body):
        self.publishes += 1
        if self.before_publish is not None:
            self.before_publish()
        if self.hold is not None:
            hold, self.hold = self.hold, None
            hold.wait(5)
        if self.fail_next:
            self.fail_next = False
            raise HcsError("network down")
        return super().publish(topic_id, body)


class FakeSwap:
    def __init__(self, result: SwapResult | None = None) -> None:
        self.result = result or SwapResult("0xabc", None, False)
        self.calls = 0
        self.entered = threading.Event()
        self.release = threading.Event()
        self.block = False

    def execute(self, round_id, direction, size_usd, max_slip_bps):
        self.calls += 1
        if self.block:
            self.entered.set()
            self.release.wait(5)
        return self.result


class LockGate:
    # Sets `waiting` when the second request reaches the round lock, just before it blocks on it.
    def __init__(self) -> None:
        self.requests = 0
        self.waiting = threading.Event()
        self._guard = threading.Lock()
        self._real = rounds._round_lock

    def __call__(self, round_id: str) -> "GatedLock":
        return GatedLock(self._real(round_id), self)

    def arrive(self) -> None:
        with self._guard:
            self.requests += 1
            if self.requests == 2:
                self.waiting.set()


class GatedLock:
    def __init__(self, lock: threading.Lock, gate: LockGate) -> None:
        self._lock = lock
        self._gate = gate

    def __enter__(self) -> None:
        self._gate.arrive()
        self._lock.acquire()

    def __exit__(self, *exc) -> None:
        self._lock.release()


class StubModel:
    name = "stub"

    def __init__(self, p_up: float = 0.9) -> None:
        self.p_up = p_up

    def predict_p_up(self, samples):
        return self.p_up


class Clock:
    def __init__(self, when: datetime) -> None:
        self.now = when


SAMPLES = [
    Sample("2026-12-05T10:00:00Z", Decimal("3400"), "q1"),
    Sample("2026-12-05T10:04:00Z", Decimal("3410"), "q2"),
]


class Rig:
    def __init__(self, **settings_kwargs) -> None:
        self.settings = Settings(
            _env_file=None,
            internal_token=TOKEN,
            ens_name="moth.parent.eth",
            topic_commits=TOPIC,
            round_seconds=300,
            max_swap_usd=5.0,
            settlement_url="http://settlement.test",
            **settings_kwargs,
        )
        engine = make_engine("sqlite:///:memory:")
        init_schema(engine)
        self.vault = Vault(engine)
        self.hcs = FlakyHcs()
        self.swap = FakeSwap()
        self.model = StubModel()
        self.clock = Clock(BEFORE_OPEN)
        app = create_app()
        app.dependency_overrides[get_settings] = lambda: self.settings
        app.dependency_overrides[get_vault] = lambda: self.vault
        app.dependency_overrides[get_publisher] = lambda: self.hcs
        app.dependency_overrides[get_prices] = lambda: FakePriceClient(SAMPLES)
        app.dependency_overrides[get_model] = lambda: self.model
        app.dependency_overrides[get_swap_client] = lambda: self.swap
        app.dependency_overrides[get_now] = lambda: self.clock.now
        self.client = TestClient(app)

    def commit(self, round_id: str = ROUND, opens: str = OPENS, closes: str = CLOSES):
        return self.client.post(
            "/commit",
            json={"game": "race", "id": round_id, "opensAt": opens, "closesAt": closes},
            headers=AUTH,
        )

    def reveal(self, round_id: str = ROUND):
        return self.client.post("/reveal", json={"game": "race", "id": round_id}, headers=AUTH)

    def commit_topic(self):
        return self.hcs.messages(TOPIC)


def test_repeated_commit_returns_identical_body_and_publishes_once() -> None:
    rig = Rig()
    first, second = rig.commit(), rig.commit()
    assert first.status_code == second.status_code == 200
    assert first.json() == second.json()
    assert len(rig.commit_topic()) == 1


def test_failed_publish_is_republished_with_stored_plan() -> None:
    rig = Rig()
    rig.hcs.fail_next = True
    assert rig.commit().status_code == 503
    assert rig.commit_topic() == []
    stored = rig.vault.get(ROUND)
    assert stored is not None and stored.commit_seq is None

    response = rig.commit()
    assert response.status_code == 200
    assert len(rig.commit_topic()) == 1
    assert response.json()["commitment"] == commitment_of(
        {"dir": "UP", "pUp": 0.9, "sizeUsd": 4.0, "maxSlipBps": 50}, stored.salt
    )
    assert rig.vault.get(ROUND).salt == stored.salt


def test_concurrent_commits_publish_once(monkeypatch) -> None:
    rig = Rig()
    gate = LockGate()
    monkeypatch.setattr(rounds, "_round_lock", gate)
    hold = threading.Event()
    rig.hcs.hold = hold
    results = []

    def call():
        results.append(rig.commit())

    threads = [threading.Thread(target=call) for _ in range(2)]
    for thread in threads:
        thread.start()
    assert gate.waiting.wait(5)
    threads[1].join(0.2)
    assert rig.hcs.publishes == 1
    hold.set()
    for thread in threads:
        thread.join()
    assert [r.status_code for r in results] == [200, 200]
    assert results[0].json() == results[1].json()
    assert len(rig.commit_topic()) == 1


def test_paused_without_row_is_423_and_publishes_nothing() -> None:
    rig = Rig(ghost_paused=True)
    response = rig.commit()
    assert response.status_code == 423
    assert response.json()["error"]["code"] == "GHOST_PAUSED"
    assert rig.commit_topic() == []


def test_paused_with_stored_commit_returns_that_commit() -> None:
    rig = Rig()
    original = rig.commit().json()
    rig.settings.ghost_paused = True
    response = rig.commit()
    assert response.status_code == 200
    assert response.json() == original


def test_paused_recovery_republishes_stored_commit() -> None:
    rig = Rig()
    rig.hcs.fail_next = True
    assert rig.commit().status_code == 503
    stored = rig.vault.get(ROUND)
    rig.settings.ghost_paused = True

    response = rig.commit()
    assert response.status_code == 200
    assert len(rig.commit_topic()) == 1
    assert response.json()["commitment"] == commitment_of(json.loads(stored.plan_json), stored.salt)
    assert rig.vault.get(ROUND).salt == stored.salt


def test_commit_at_or_after_open_is_too_late() -> None:
    rig = Rig()
    rig.clock.now = datetime(2026, 12, 5, 10, 5, tzinfo=UTC)
    response = rig.commit()
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "TOO_LATE"
    assert rig.commit_topic() == []


def test_stored_commit_without_seq_after_open_is_too_late_and_unpublished() -> None:
    rig = Rig()
    rig.hcs.fail_next = True
    assert rig.commit().status_code == 503
    rig.clock.now = datetime(2026, 12, 5, 10, 5, tzinfo=UTC)

    response = rig.commit()
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "TOO_LATE"
    assert rig.commit_topic() == []
    assert rig.vault.get(ROUND).commit_seq is None


def test_empty_ens_name_is_500_before_publish() -> None:
    rig = Rig()
    rig.settings.ens_name = ""
    response = rig.commit()
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "INTERNAL"
    assert rig.commit_topic() == []


@pytest.mark.parametrize(
    "round_id, opens, closes",
    [
        ("r-2026-12-05T10:03Z", "2026-12-05T10:03:00Z", "2026-12-05T10:08:00Z"),
        (ROUND, "2026-12-05T10:06:00Z", CLOSES),
        (ROUND, OPENS, "2026-12-05T10:09:00Z"),
        (ROUND, "2026-1-05T10:05:00Z", CLOSES),
        ("r-2026-13-05T10:05Z", OPENS, CLOSES),
    ],
)
def test_bad_commit_shape_is_422(round_id: str, opens: str, closes: str) -> None:
    rig = Rig()
    response = rig.commit(round_id, opens, closes)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"
    assert rig.commit_topic() == []


def test_commit_without_token_is_401() -> None:
    rig = Rig()
    response = rig.client.post(
        "/commit",
        json={"game": "race", "id": ROUND, "opensAt": OPENS, "closesAt": CLOSES},
    )
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_reveal_before_close_is_425() -> None:
    rig = Rig()
    rig.commit()
    rig.clock.now = BEFORE_CLOSE
    response = rig.reveal()
    assert response.status_code == 425
    assert response.json()["error"]["code"] == "TOO_EARLY"


def test_reveal_unknown_round_is_404() -> None:
    rig = Rig()
    rig.clock.now = AFTER_CLOSE
    response = rig.reveal()
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "ROUND_NOT_FOUND"


def test_reveal_after_close_matches_shape_and_commitment() -> None:
    rig = Rig()
    commit = rig.commit().json()
    rig.clock.now = AFTER_CLOSE
    response = rig.reveal()
    assert response.status_code == 200
    body = response.json()
    assert set(body) == REVEAL_KEYS
    assert body["swapTx"] == "0xabc" and body["swapError"] is None
    assert commitment_of(body["plan"], body["salt"]) == commit["commitment"]
    reveal_msg = rig.commit_topic()[-1].body
    assert reveal_msg == {
        "v": 1,
        "type": "reveal",
        "game": "race",
        "id": ROUND,
        "plan": body["plan"],
        "salt": body["salt"],
        "swapTx": "0xabc",
        "swapError": None,
    }


def test_reveal_without_commit_is_409_and_skips_swap() -> None:
    rig = Rig()
    rig.vault.put_if_absent(SecretRecord(ROUND, "race", '{"dir":"UP"}', "00" * 32))
    rig.clock.now = AFTER_CLOSE
    response = rig.reveal()
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "COMMIT_PENDING"
    assert rig.swap.calls == 0
    assert rig.commit_topic() == []


def test_sequential_reveals_swap_once() -> None:
    rig = Rig()
    rig.commit()
    rig.clock.now = AFTER_CLOSE
    first, second = rig.reveal(), rig.reveal()
    assert first.json() == second.json()
    assert rig.swap.calls == 1
    assert len(rig.commit_topic()) == 2


def test_concurrent_reveals_swap_once_while_swap_blocks(monkeypatch) -> None:
    rig = Rig()
    rig.commit()
    rig.clock.now = AFTER_CLOSE
    rig.swap.block = True
    gate = LockGate()
    monkeypatch.setattr(rounds, "_round_lock", gate)
    results = []

    def call():
        results.append(rig.reveal())

    first = threading.Thread(target=call)
    first.start()
    assert rig.swap.entered.wait(5)
    second = threading.Thread(target=call)
    second.start()
    assert gate.waiting.wait(5)
    second.join(0.2)
    assert rig.swap.calls == 1
    rig.swap.release.set()
    first.join()
    second.join()
    assert [r.status_code for r in results] == [200, 200]
    assert results[0].json() == results[1].json()
    assert rig.swap.calls == 1
    assert len(rig.commit_topic()) == 2


def test_reveal_publish_failure_retry_keeps_swap_result() -> None:
    rig = Rig()
    rig.commit()
    rig.clock.now = AFTER_CLOSE
    rig.hcs.fail_next = True
    assert rig.reveal().status_code == 503
    response = rig.reveal()
    assert response.status_code == 200
    assert response.json()["swapTx"] == "0xabc"
    assert rig.swap.calls == 1


def test_vetoed_swap_publishes_null_tx_with_error() -> None:
    rig = Rig()
    rig.swap.result = SwapResult(None, "over_daily_cap", True)
    rig.commit()
    rig.clock.now = AFTER_CLOSE
    body = rig.reveal().json()
    assert body["swapTx"] is None
    assert body["swapError"] == "over_daily_cap"


def test_quote_unavailable_is_published_as_is() -> None:
    rig = Rig()
    rig.swap.result = SwapResult(None, "quote_unavailable", False)
    rig.commit()
    rig.clock.now = AFTER_CLOSE
    body = rig.reveal().json()
    assert body["swapError"] == "quote_unavailable"
    assert len(rig.commit_topic()) == 2


def test_settlement_transport_failure_publishes_unreachable() -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    rig = Rig()
    rig.swap = SwapClient(
        "http://settlement.test", TOKEN, httpx.Client(transport=httpx.MockTransport(refuse))
    )
    rig.commit()
    rig.clock.now = AFTER_CLOSE
    body = rig.reveal().json()
    assert body["swapTx"] is None
    assert body["swapError"] == "settlement_unreachable"


@pytest.mark.parametrize("p_up", [0.5, 0.52])
def test_flat_plan_is_not_planned_and_skips_swap(p_up: float) -> None:
    rig = Rig()
    rig.model.p_up = p_up
    rig.commit()
    rig.clock.now = AFTER_CLOSE
    body = rig.reveal().json()
    assert body["plan"]["dir"] == "FLAT"
    assert body["swapError"] == "not_planned"
    assert rig.swap.calls == 0
    assert rig.vault.get(ROUND).swap_error == "not_planned"


def test_zero_size_is_not_planned() -> None:
    rig = Rig()
    rig.settings.max_swap_usd = 0.0
    rig.commit()
    rig.clock.now = AFTER_CLOSE
    body = rig.reveal().json()
    assert body["plan"]["sizeUsd"] == 0
    assert body["swapError"] == "not_planned"
    assert rig.swap.calls == 0


def test_paused_reveal_skips_swap() -> None:
    rig = Rig()
    rig.commit()
    rig.settings.ghost_paused = True
    rig.clock.now = AFTER_CLOSE
    body = rig.reveal().json()
    assert body["swapError"] == "ghost_paused"
    assert rig.swap.calls == 0
    assert rig.vault.get(ROUND).swap_error == "ghost_paused"


def test_attempt_without_result_is_swap_outcome_unknown() -> None:
    rig = Rig()
    rig.commit()
    rig.vault.mark_swap_attempt(ROUND, "2026-12-05T10:10:01Z")
    rig.clock.now = AFTER_CLOSE
    body = rig.reveal().json()
    assert body["swapTx"] is None
    assert body["swapError"] == "swap_outcome_unknown"
    assert rig.swap.calls == 0


def test_empty_swap_answer_is_swap_outcome_unknown() -> None:
    rig = Rig()
    rig.swap.result = SwapResult(None, None, False)
    rig.commit()
    rig.clock.now = AFTER_CLOSE
    assert rig.reveal().json()["swapError"] == "swap_outcome_unknown"


def test_reveal_without_token_is_401() -> None:
    rig = Rig()
    response = rig.client.post("/reveal", json={"game": "race", "id": ROUND})
    assert response.status_code == 401


def test_swap_client_rejects_non_200_as_unknown() -> None:
    client = SwapClient(
        "http://settlement.test",
        TOKEN,
        httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(500))),
    )
    assert client.execute(ROUND, "UP", 4.0, 50) == SwapResult(None, "swap_outcome_unknown", False)


TX = "0x" + "ab" * 32


def test_swap_client_parses_answer_and_sends_token() -> None:
    seen = {}

    def answer(request: httpx.Request) -> httpx.Response:
        seen["token"] = request.headers["x-internal-token"]
        seen["body"] = request.read().decode()
        return httpx.Response(200, json={"swapTx": TX, "error": None, "vetoed": False})

    client = SwapClient(
        "http://settlement.test/", TOKEN, httpx.Client(transport=httpx.MockTransport(answer))
    )
    assert client.execute(ROUND, "DOWN", 2.5, 40) == SwapResult(TX, None, False)
    assert seen["token"] == TOKEN
    assert '"dir":"DOWN"' in seen["body"]


def test_swap_client_rejects_malformed_answer() -> None:
    client = SwapClient(
        "http://settlement.test",
        TOKEN,
        httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={}))),
    )
    assert client.execute(ROUND, "UP", 4.0, 50).error == "swap_outcome_unknown"


@pytest.mark.parametrize(
    "answer",
    [
        {"swapTx": None, "error": "x" * 900, "vetoed": True},
        {"swapTx": None, "error": "Over Cap", "vetoed": True},
        {"swapTx": None, "error": "a" * 65, "vetoed": True},
        {"swapTx": "0x" + "ab" * 31, "error": None, "vetoed": False},
        {"swapTx": "0x" + "zz" * 32, "error": None, "vetoed": False},
        {"swapTx": None, "error": None, "vetoed": False},
    ],
)
def test_swap_client_rejects_unsafe_answer_as_unknown(answer: dict) -> None:
    client = SwapClient(
        "http://settlement.test",
        TOKEN,
        httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json=answer))),
    )
    assert client.execute(ROUND, "UP", 4.0, 50) == SwapResult(None, "swap_outcome_unknown", False)


@pytest.mark.parametrize(
    "exc, code",
    [
        (httpx.ConnectError, "settlement_unreachable"),
        (httpx.ConnectTimeout, "settlement_unreachable"),
        (httpx.PoolTimeout, "settlement_unreachable"),
        (httpx.ReadTimeout, "swap_outcome_unknown"),
        (httpx.ReadError, "swap_outcome_unknown"),
        (httpx.WriteError, "swap_outcome_unknown"),
        (httpx.RemoteProtocolError, "swap_outcome_unknown"),
    ],
)
def test_swap_client_transport_failure_code(exc: type[httpx.TransportError], code: str) -> None:
    def fail(request: httpx.Request) -> httpx.Response:
        raise exc("failed", request=request)

    client = SwapClient(
        "http://settlement.test", TOKEN, httpx.Client(transport=httpx.MockTransport(fail))
    )
    assert client.execute(ROUND, "UP", 4.0, 50) == SwapResult(None, code, False)


@pytest.mark.parametrize("status", [400, 401, 404, 422])
def test_swap_client_rejection_before_execution_is_unreachable(status: int) -> None:
    client = SwapClient(
        "http://settlement.test",
        TOKEN,
        httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(status))),
    )
    assert client.execute(ROUND, "UP", 4.0, 50) == SwapResult(None, "settlement_unreachable", False)


def test_swap_client_empty_url_is_unreachable() -> None:
    client = SwapClient("", TOKEN)
    assert client.execute(ROUND, "UP", 4.0, 50) == SwapResult(None, "settlement_unreachable", False)


def test_swap_client_invalid_url_is_unreachable_without_sending() -> None:
    sent: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        return httpx.Response(200)

    client = SwapClient(
        "http://settlement.test:abc", TOKEN, httpx.Client(transport=httpx.MockTransport(record))
    )
    assert client.execute(ROUND, "UP", 4.0, 50) == SwapResult(None, "settlement_unreachable", False)
    assert sent == []


def test_swap_tx_is_stored_before_reveal_publishes() -> None:
    rig = Rig()
    rig.commit()
    rig.clock.now = AFTER_CLOSE
    stored_at_publish: list[SecretRecord] = []
    rig.hcs.before_publish = lambda: stored_at_publish.append(rig.vault.get(ROUND))
    assert rig.reveal().status_code == 200
    assert stored_at_publish[-1].swap_tx == "0xabc"
    assert stored_at_publish[-1].swap_error is None


@pytest.mark.parametrize("url", ["", "settlement.test", "http://settlement.test:abc"])
def test_bad_settlement_url_reveals_unreachable_not_500(url: str) -> None:
    rig = Rig()
    rig.swap = SwapClient(url, TOKEN)
    rig.commit()
    rig.clock.now = AFTER_CLOSE
    response = rig.reveal()
    assert response.status_code == 200
    assert response.json()["swapError"] == "settlement_unreachable"
    assert rig.vault.get(ROUND).swap_error == "settlement_unreachable"
    assert rig.reveal().json()["swapError"] == "settlement_unreachable"
