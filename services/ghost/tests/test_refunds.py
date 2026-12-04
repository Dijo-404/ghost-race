import threading
from collections.abc import Iterator
from datetime import UTC, datetime
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from hiero_sdk_python import PrivateKey, ResponseCode, TransferTransaction
from sqlalchemy import select

from ghost.app import create_app
from ghost.config import Settings, get_settings
from ghost.db import init_schema, make_engine, refunds
from ghost.hcs import FakeHcs, get_publisher
from ghost.refunds import (
    HederaTransferer,
    get_clock,
    get_transferer,
    refund_cap,
    tx_expired,
    tx_id_dashed,
)
from ghost.routes.refunds import get_mirror_http
from ghost.vault import Vault, get_vault

ROUND = "r-2026-12-05T10:05Z"
FORTUNE = "f-1a2b3c4d"
ACCOUNT = "0.0.123456"
TOKEN = "tok"
AUTH = {"x-internal-token": TOKEN}
ENTRY_FEE = "50000000"
FORTUNE_FEE = "100000000"
LEDGER_TOPIC = "0.0.7"
MIRROR = "https://mirror.test"
START = 1764929501
FIRST_TX = f"0.0.G@{START}.000000000"
HELD_TX = "0.0.G@1764929400.000000000"


def tx_at(seconds: int, nanos: int) -> str:
    return f"0.0.G@{seconds}.{nanos:09d}"


class Clock:
    def __init__(self) -> None:
        self.seconds = START

    def __call__(self) -> datetime:
        return datetime.fromtimestamp(self.seconds, UTC)


class FakeTransferer:
    def __init__(self, clock: Clock) -> None:
        self.clock = clock
        self.attempts: list[tuple[str, int, str]] = []
        self.sends: list[tuple[str, int, str]] = []
        self.minted = 0
        self.fail_next = False
        self.fail_status: str | None = None
        self.gate: threading.Event | None = None
        self.entered = threading.Event()

    def new_tx_id(self) -> str:
        self.minted += 1
        return tx_at(self.clock.seconds, self.minted - 1)

    def send_hbar(self, to_account: str, tinybar: int, tx_id: str) -> str:
        self.attempts.append((to_account, tinybar, tx_id))
        self.entered.set()
        if self.gate is not None:
            assert self.gate.wait(5)
        if self.fail_next:
            self.fail_next = False
            raise RuntimeError("network timeout")
        if self.fail_status:
            raise RuntimeError(f"transfer {tx_id} reached consensus with {self.fail_status}")
        self.sends.append((to_account, tinybar, tx_id))
        return tx_id


class FakeMirror:
    def __init__(self) -> None:
        self.landed: set[str] = set()
        self.failed: dict[str, str] = {}
        self.head = START + 1000
        self.fail = False
        self.paths: list[str] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.paths.append(request.url.path)
        if self.fail:
            return httpx.Response(503)
        if request.url.path == "/api/v1/blocks":
            return httpx.Response(200, json={"blocks": [{"consensus_end": f"{self.head}.0"}]})
        name = request.url.path.rsplit("/", 1)[-1]
        if name in self.landed:
            return httpx.Response(200, json={"transactions": [{"result": "SUCCESS"}]})
        if name in self.failed:
            return httpx.Response(200, json={"transactions": [{"result": self.failed[name]}]})
        return httpx.Response(404, json={"_status": {"messages": []}})


class FlakyHcs(FakeHcs):
    def __init__(self) -> None:
        super().__init__()
        self.fail_next = False

    def publish(self, topic_id, body):
        if self.fail_next:
            self.fail_next = False
            raise RuntimeError("hcs down")
        return super().publish(topic_id, body)


@pytest.fixture
def settings() -> Settings:
    return Settings(
        _env_file=None,
        internal_token=TOKEN,
        entry_fee_tinybar=ENTRY_FEE,
        fortune_fee_tinybar=FORTUNE_FEE,
        topic_ledger=LEDGER_TOPIC,
        mirror_node_url=MIRROR,
    )


@pytest.fixture
def harness(settings: Settings) -> Iterator[dict]:
    engine = make_engine("sqlite:///:memory:")
    init_schema(engine)
    clock = Clock()
    vault = Vault(engine, clock=clock)
    transferer, mirror, hcs = FakeTransferer(clock), FakeMirror(), FlakyHcs()
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_clock] = lambda: clock
    app.dependency_overrides[get_vault] = lambda: vault
    app.dependency_overrides[get_transferer] = lambda: transferer
    app.dependency_overrides[get_publisher] = lambda: hcs
    app.dependency_overrides[get_mirror_http] = lambda: httpx.Client(
        transport=httpx.MockTransport(mirror.handler)
    )
    yield {
        "client": TestClient(app),
        "engine": engine,
        "clock": clock,
        "vault": vault,
        "transferer": transferer,
        "mirror": mirror,
        "hcs": hcs,
    }


def body(**over: str) -> dict[str, str]:
    base = {
        "roundId": ROUND,
        "account": ACCOUNT,
        "amountTinybar": ENTRY_FEE,
        "reason": "player_beats_ghost",
    }
    base.update(over)
    return base


def post(harness: dict, payload: dict, headers: dict | None = None) -> httpx.Response:
    sent = AUTH if headers is None else headers
    return harness["client"].post("/refunds", json=payload, headers=sent)


def ledger_bodies(hcs: FakeHcs) -> list[dict]:
    return [m.body for m in hcs.messages(LEDGER_TOPIC)]


def stored(harness: dict) -> dict:
    with harness["engine"].connect() as conn:
        row = conn.execute(
            select(refunds).where(refunds.c.round_id == ROUND, refunds.c.account == ACCOUNT)
        ).one()
    return dict(row._mapping)


def test_missing_or_wrong_token_is_rejected_without_transfer(harness: dict) -> None:
    assert post(harness, body(), headers={}).status_code == 401
    assert post(harness, body(), headers={"x-internal-token": "nope"}).status_code == 401
    assert harness["transferer"].attempts == []


def test_empty_entry_fee_config_is_unavailable_without_transfer(
    harness: dict, settings: Settings
) -> None:
    settings.entry_fee_tinybar = ""
    response = post(harness, body())
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "UPSTREAM_UNAVAILABLE"
    assert harness["transferer"].attempts == []
    assert ledger_bodies(harness["hcs"]) == []


def test_race_amount_one_above_entry_fee_is_rejected(harness: dict) -> None:
    response = post(harness, body(amountTinybar=str(int(ENTRY_FEE) + 1)))
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"
    assert harness["transferer"].attempts == []


def test_race_amount_equal_to_entry_fee_is_paid(harness: dict) -> None:
    assert post(harness, body(amountTinybar=ENTRY_FEE)).status_code == 200
    assert harness["transferer"].sends[0][1] == int(ENTRY_FEE)


def test_fortune_amount_one_above_fortune_fee_is_rejected(harness: dict) -> None:
    over = body(roundId=FORTUNE, amountTinybar=str(int(FORTUNE_FEE) + 1))
    assert post(harness, over).status_code == 422
    assert harness["transferer"].attempts == []


def test_fortune_amount_equal_to_fortune_fee_is_paid(harness: dict) -> None:
    assert post(harness, body(roundId=FORTUNE, amountTinybar=FORTUNE_FEE)).status_code == 200


@pytest.mark.parametrize(
    "bad",
    [
        {"account": "123"},
        {"amountTinybar": "0"},
        {"amountTinybar": "-5"},
        {"amountTinybar": "1.5"},
        {"reason": "void"},
        {"roundId": "x-2026"},
    ],
)
def test_invalid_body_is_rejected_without_transfer(harness: dict, bad: dict) -> None:
    assert post(harness, body(**bad)).status_code == 422
    assert harness["transferer"].attempts == []


@pytest.mark.parametrize(
    "reason", ["player_beats_ghost", "void_round", "late_entry", "fortune_seal_failed"]
)
def test_each_reason_is_paid(harness: dict, reason: str) -> None:
    assert post(harness, body(reason=reason)).status_code == 200


def test_same_round_and_account_is_paid_once(harness: dict) -> None:
    first = post(harness, body())
    second = post(harness, body())
    assert first.status_code == second.status_code == 200
    assert first.json() == second.json() == {"tx": FIRST_TX}
    assert len(harness["transferer"].sends) == 1
    assert len(ledger_bodies(harness["hcs"])) == 1


def test_held_row_is_pending_without_transfer_or_ledger(harness: dict) -> None:
    harness["vault"].reserve_refund(ROUND, ACCOUNT, ENTRY_FEE, HELD_TX)
    response = post(harness, body())
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "REFUND_PENDING"
    assert harness["transferer"].attempts == []
    assert ledger_bodies(harness["hcs"]) == []


def test_concurrent_retry_while_send_in_flight_is_pending_and_sends_once(harness: dict) -> None:
    transferer = harness["transferer"]
    transferer.gate = threading.Event()
    first: dict[str, httpx.Response] = {}
    worker = threading.Thread(target=lambda: first.update(r=post(harness, body())))
    worker.start()
    assert transferer.entered.wait(5)

    second = post(harness, body())
    transferer.gate.set()
    worker.join(5)

    assert second.status_code == 409
    assert second.json()["error"]["code"] == "REFUND_PENDING"
    assert first["r"].status_code == 200
    assert len(transferer.attempts) == 1 and len(transferer.sends) == 1
    assert len(ledger_bodies(harness["hcs"])) == 1


def test_transfer_raising_once_is_retried_with_the_same_tx_id(harness: dict) -> None:
    harness["transferer"].fail_next = True
    assert post(harness, body()).status_code == 503
    assert stored(harness)["tx"] is None

    response = post(harness, body())
    assert response.status_code == 200
    first_attempt, second_attempt = harness["transferer"].attempts
    assert first_attempt[2] == second_attempt[2] == FIRST_TX
    assert len(harness["transferer"].sends) == 1
    assert response.json() == {"tx": FIRST_TX}


@pytest.mark.parametrize("age", [0, 200])
def test_landed_transfer_is_never_sent_again(harness: dict, age: int) -> None:
    harness["transferer"].fail_next = True
    assert post(harness, body()).status_code == 503
    harness["mirror"].landed.add(tx_id_dashed(FIRST_TX))
    harness["clock"].seconds += age

    response = post(harness, body())
    assert response.status_code == 200
    assert response.json() == {"tx": FIRST_TX}
    assert len(harness["transferer"].attempts) == 1
    assert harness["mirror"].paths[-1] == "/api/v1/transactions/0.0.G-1764929501-000000000"
    assert len(ledger_bodies(harness["hcs"])) == 1


def test_expired_unseen_id_is_replaced_before_resend(harness: dict) -> None:
    harness["transferer"].fail_next = True
    assert post(harness, body()).status_code == 503
    harness["clock"].seconds += 200

    response = post(harness, body())
    assert response.status_code == 200
    first_attempt, second_attempt = harness["transferer"].attempts
    assert first_attempt[2] == FIRST_TX
    assert second_attempt[2] != FIRST_TX
    assert response.json() == {"tx": second_attempt[2]}
    assert stored(harness)["tx_id"] == second_attempt[2]
    assert ledger_bodies(harness["hcs"])[0]["tx"] == second_attempt[2]


def test_unseen_id_inside_validity_window_is_resent_with_same_id(harness: dict) -> None:
    harness["transferer"].fail_next = True
    assert post(harness, body()).status_code == 503
    harness["clock"].seconds += 100

    assert post(harness, body()).status_code == 200
    assert [a[2] for a in harness["transferer"].attempts] == [FIRST_TX, FIRST_TX]


def test_failed_consensus_id_is_replaced_and_ledger_stays_empty_until_paid(harness: dict) -> None:
    harness["transferer"].fail_status = "INSUFFICIENT_PAYER_BALANCE"
    assert post(harness, body()).status_code == 503
    assert stored(harness)["tx"] is None
    assert ledger_bodies(harness["hcs"]) == []

    harness["mirror"].failed[tx_id_dashed(FIRST_TX)] = "INSUFFICIENT_PAYER_BALANCE"
    harness["transferer"].fail_status = None
    response = post(harness, body())

    assert response.status_code == 200
    first_attempt, second_attempt = harness["transferer"].attempts
    assert first_attempt[2] == FIRST_TX
    assert second_attempt[2] != FIRST_TX
    assert len(harness["transferer"].sends) == 1
    assert response.json() == {"tx": second_attempt[2]}
    assert stored(harness)["tx_id"] == second_attempt[2]


def test_mirror_non_success_result_inside_window_still_replaces_the_id(harness: dict) -> None:
    harness["transferer"].fail_next = True
    assert post(harness, body()).status_code == 503
    harness["mirror"].failed[tx_id_dashed(FIRST_TX)] = "INVALID_ACCOUNT_ID"

    assert post(harness, body()).status_code == 200
    assert harness["transferer"].attempts[-1][2] != FIRST_TX
    assert len(harness["transferer"].sends) == 1


def test_mirror_failure_releases_row_and_sends_nothing(harness: dict) -> None:
    harness["mirror"].fail = True
    assert post(harness, body()).status_code == 502
    assert harness["transferer"].attempts == []
    assert stored(harness)["tx"] is None
    assert ledger_bodies(harness["hcs"]) == []

    harness["mirror"].fail = False
    response = post(harness, body())
    assert response.status_code == 200
    assert response.json() == {"tx": FIRST_TX}
    assert len(harness["transferer"].sends) == 1


@pytest.mark.parametrize(
    "account",
    ["0.0.123456\n", " 0.0.123456", "0.0.１２３４５６", "0.0.123456 ", "123456"],
)
def test_non_canonical_account_is_rejected_without_transfer(harness: dict, account: str) -> None:
    assert post(harness, body(account=account)).status_code == 422
    assert harness["transferer"].attempts == []


@pytest.mark.parametrize("amount", ["50000000\n", "５０", "+50", "0x10", ""])
def test_non_canonical_amount_is_rejected_without_transfer(harness: dict, amount: str) -> None:
    assert post(harness, body(amountTinybar=amount)).status_code == 422
    assert harness["transferer"].attempts == []


def test_leading_zeros_share_one_key_and_canonical_ledger_amount(harness: dict) -> None:
    first = post(harness, body(account="0.0.0123456", amountTinybar="0050000000"))
    second = post(harness, body(account=ACCOUNT, amountTinybar=ENTRY_FEE))
    assert first.status_code == second.status_code == 200
    assert len(harness["transferer"].sends) == 1
    assert ledger_bodies(harness["hcs"])[0]["amount"] == ENTRY_FEE
    assert ledger_bodies(harness["hcs"])[0]["payee"] == ACCOUNT


def test_publish_failure_after_transfer_publishes_once_without_second_transfer(
    harness: dict,
) -> None:
    harness["hcs"].fail_next = True
    assert post(harness, body()).status_code == 502
    assert len(harness["transferer"].sends) == 1
    assert ledger_bodies(harness["hcs"]) == []
    assert stored(harness)["tx"] is None
    harness["mirror"].landed.add(tx_id_dashed(FIRST_TX))

    response = post(harness, body())
    assert response.status_code == 200
    assert response.json() == {"tx": FIRST_TX}
    assert len(harness["transferer"].attempts) == 1
    assert [entry["tx"] for entry in ledger_bodies(harness["hcs"])] == [FIRST_TX]

    assert post(harness, body()).status_code == 200
    assert len(harness["transferer"].attempts) == 1
    assert len(ledger_bodies(harness["hcs"])) == 1
    assert stored(harness)["tx"] == FIRST_TX
    assert stored(harness)["ledger_seq"] is not None


@pytest.mark.parametrize("head", [START, START + 120])
def test_lagging_mirror_does_not_replace_expired_id(harness: dict, head: int) -> None:
    harness["transferer"].fail_next = True
    assert post(harness, body()).status_code == 503
    harness["clock"].seconds += 200
    harness["mirror"].head = head

    response = post(harness, body())
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "UPSTREAM_UNAVAILABLE"
    assert [a[2] for a in harness["transferer"].attempts] == [FIRST_TX]
    assert stored(harness)["tx"] is None
    assert ledger_bodies(harness["hcs"]) == []

    harness["mirror"].head = START + 121
    assert post(harness, body()).status_code == 200
    assert harness["transferer"].attempts[-1][2] != FIRST_TX
    assert len(harness["transferer"].sends) == 1


def test_published_ledger_matches_cost_entry_shape(harness: dict) -> None:
    assert post(harness, body()).status_code == 200
    assert ledger_bodies(harness["hcs"]) == [
        {
            "v": 1,
            "type": "ledger",
            "kind": "cost",
            "source": "refund",
            "amount": ENTRY_FEE,
            "unit": "tinybar",
            "payee": ACCOUNT,
            "tx": FIRST_TX,
            "ref": ROUND,
        }
    ]


def test_refund_cap_picks_fee_by_round_prefix(settings: Settings) -> None:
    assert refund_cap(ROUND, settings) == int(ENTRY_FEE)
    assert refund_cap(FORTUNE, settings) == int(FORTUNE_FEE)


def test_tx_id_dashed_matches_mirror_path_form() -> None:
    assert tx_id_dashed("0.0.G@1764929500.000000000") == "0.0.G-1764929500-000000000"


def test_tx_expiry_uses_valid_start_with_grace() -> None:
    def at(seconds: int) -> datetime:
        return datetime.fromtimestamp(seconds, UTC)

    assert not tx_expired(FIRST_TX, at(START + 180))
    assert tx_expired(FIRST_TX, at(START + 181))
    assert not tx_expired(FIRST_TX, at(START - 5))


def test_hedera_transferer_raises_when_receipt_status_is_not_success(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    receipt = SimpleNamespace(status=ResponseCode.INSUFFICIENT_PAYER_BALANCE)
    monkeypatch.setattr(TransferTransaction, "execute", lambda self, client: receipt)
    transferer = HederaTransferer("testnet", "0.0.1", PrivateKey.generate_ecdsa().to_string())
    monkeypatch.setattr(transferer, "_operator_client", lambda: None)
    with pytest.raises(RuntimeError, match="INSUFFICIENT_PAYER_BALANCE"):
        transferer.send_hbar("0.0.123456", 5, "0.0.1@1764929501.000000000")
