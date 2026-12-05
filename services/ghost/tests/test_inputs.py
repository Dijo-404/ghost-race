import base64
import json

import httpx
import pytest

from ghost.inputs import InputResult, OutsideInput

URL = "http://input.test/quote"
ROUND = "r-2026-12-05T10:05Z"
PAY_TO = "0.0.777"
PRICE = 1_000
TOPIC = "0.0.9"
PAID = "0.0.123@1764929110.000000000"


def receipt(success: bool = True, tx: str = PAID) -> str:
    return base64.b64encode(json.dumps({"success": success, "transaction": tx}).encode()).decode()


def requirement(amount: str = "500", asset: str = "0.0.0") -> dict:
    return {"scheme": "exact", "asset": asset, "maxAmountRequired": amount, "payTo": PAY_TO}


class FakeServer:
    def __init__(self, body=None, status=200, settled=True, required=None) -> None:
        self.body = {"value": 3.5} if body is None else body
        self.status = status
        self.settled = settled
        self.required = requirement() if required is None else required
        self.requests: list[httpx.Request] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.headers.get("X-PAYMENT") is None:
            return httpx.Response(402, json={"x402Version": 1, "accepts": [self.required]})
        headers = {"X-PAYMENT-RESPONSE": receipt()} if self.settled else {}
        return httpx.Response(self.status, json=self.body, headers=headers)


class FakePayer:
    def __init__(self) -> None:
        self.calls: list[dict] = []

    def pay(self, req: dict) -> str:
        self.calls.append(req)
        return "signed-header"


class Ledger:
    def __init__(self, fail: bool = False) -> None:
        self.entries: list[tuple[str, dict]] = []
        self.fail = fail

    def __call__(self, topic: str, body: dict) -> None:
        if self.fail:
            raise RuntimeError("hcs down")
        self.entries.append((topic, body))


def build(server: FakeServer, payer=None, ledger=None, price=PRICE, url=URL) -> OutsideInput:
    http = httpx.Client(transport=httpx.MockTransport(server.handle), follow_redirects=False)
    return OutsideInput(url, price, payer or FakePayer(), ledger or Ledger(), TOPIC, http=http)


def test_empty_url_makes_no_request_and_no_payment():
    server, payer, ledger = FakeServer(), FakePayer(), Ledger()
    assert build(server, payer, ledger, url="").fetch(ROUND) is None
    assert server.requests == [] and payer.calls == [] and ledger.entries == []


def test_unpaid_get_pays_once_and_returns_value_with_payment_tx():
    server, payer, ledger = FakeServer(), FakePayer(), Ledger()
    result = build(server, payer, ledger).fetch(ROUND)
    assert result == InputResult(value=3.5, payment_tx=PAID, payee=PAY_TO)
    assert len(payer.calls) == 1 and payer.calls[0]["payTo"] == PAY_TO
    assert [r.headers.get("X-PAYMENT") for r in server.requests] == [None, "signed-header"]


def test_ledger_cost_entry_matches_contract_fields():
    ledger = Ledger()
    build(FakeServer(), ledger=ledger).fetch(ROUND)
    [(topic, body)] = ledger.entries
    assert topic == TOPIC
    assert body == {
        "v": 1,
        "type": "ledger",
        "kind": "cost",
        "source": "input",
        "amount": "500",
        "unit": "tinybar",
        "payee": PAY_TO,
        "tx": PAID,
        "ref": ROUND,
    }
    assert len(json.dumps(body).encode()) <= 1024


def test_second_fetch_for_same_round_makes_no_request_and_no_payment():
    server, payer = FakeServer(), FakePayer()
    client = build(server, payer)
    first = client.fetch(ROUND)
    count = len(server.requests)
    assert client.fetch(ROUND) == first
    assert len(server.requests) == count and len(payer.calls) == 1


def test_price_above_limit_pays_nothing_and_publishes_nothing():
    server, payer, ledger = FakeServer(required=requirement("1001")), FakePayer(), Ledger()
    assert build(server, payer, ledger).fetch(ROUND) is None
    assert payer.calls == [] and ledger.entries == []
    assert len(server.requests) == 1


@pytest.mark.parametrize("amount", ["0", "-5", "abc", "1.5"])
def test_malformed_amount_pays_nothing(amount):
    server, payer = FakeServer(required=requirement(amount)), FakePayer()
    assert build(server, payer).fetch(ROUND) is None
    assert payer.calls == []


def test_non_hbar_asset_pays_nothing():
    server, payer = FakeServer(required=requirement(asset="0.0.456")), FakePayer()
    assert build(server, payer).fetch(ROUND) is None
    assert payer.calls == []


def test_settled_payment_with_failing_body_is_recorded_and_returns_none():
    ledger = Ledger()
    result = build(FakeServer(status=500, body={"error": "x"}), ledger=ledger).fetch(ROUND)
    assert result is None
    assert [body["tx"] for _, body in ledger.entries] == [PAID]


@pytest.mark.parametrize("body", [{"value": "3.5"}, {"value": True}, {"other": 1}, ["x"]])
def test_body_without_numeric_value_returns_none(body):
    assert build(FakeServer(body=body)).fetch(ROUND) is None


def test_unsettled_retry_returns_none_and_publishes_nothing():
    ledger = Ledger()
    assert build(FakeServer(settled=False), ledger=ledger).fetch(ROUND) is None
    assert ledger.entries == []


def test_failed_settlement_receipt_returns_none():
    server = FakeServer()
    original = server.handle

    def failing(request: httpx.Request) -> httpx.Response:
        if request.headers.get("X-PAYMENT") is None:
            return original(request)
        return httpx.Response(
            200, json={"value": 1}, headers={"X-PAYMENT-RESPONSE": receipt(False)}
        )

    http = httpx.Client(transport=httpx.MockTransport(failing))
    ledger = Ledger()
    assert OutsideInput(URL, PRICE, FakePayer(), ledger, TOPIC, http=http).fetch(ROUND) is None
    assert ledger.entries == []


def test_redirect_is_not_followed():
    def redirect(request: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"Location": "http://elsewhere.test/x"})

    http = httpx.Client(transport=httpx.MockTransport(redirect), follow_redirects=False)
    payer = FakePayer()
    assert OutsideInput(URL, PRICE, payer, Ledger(), TOPIC, http=http).fetch(ROUND) is None
    assert payer.calls == []


def test_non_http_url_makes_no_request():
    server = FakeServer()
    assert build(server, url="file:///etc/passwd").fetch(ROUND) is None
    assert server.requests == []


def test_failed_ledger_publish_still_blocks_a_second_payment():
    server, payer = FakeServer(), FakePayer()
    client = build(server, payer, Ledger(fail=True))
    with pytest.raises(RuntimeError):
        client.fetch(ROUND)
    assert client.fetch(ROUND).value == 3.5
    assert len(payer.calls) == 1
