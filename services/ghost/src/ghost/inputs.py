import base64
import json
import math
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Protocol
from urllib.parse import urlsplit

import httpx

HBAR_ASSET = "0.0.0"
PAYMENT_HEADER = "X-PAYMENT"
RESPONSE_HEADER = "X-PAYMENT-RESPONSE"


@dataclass(frozen=True)
class InputResult:
    value: float
    payment_tx: str
    payee: str


class Payer(Protocol):
    def pay(self, requirement: dict[str, Any]) -> str: ...


class OutsideInput:
    # shortcut: memo is in process only, a restart pays again per round; persist in the vault
    def __init__(
        self,
        url: str,
        price_tinybar: int,
        payer: Payer,
        publish: Callable[[str, dict[str, Any]], None],
        ledger_topic: str,
        http: httpx.Client | None = None,
    ) -> None:
        self._url = url
        self._price = price_tinybar
        self._payer = payer
        self._publish = publish
        self._ledger_topic = ledger_topic
        self._http = http or httpx.Client(timeout=10.0, follow_redirects=False)
        self._memo: dict[str, InputResult | None] = {}

    def fetch(self, round_id: str) -> InputResult | None:
        if not self._url:
            return None
        if round_id in self._memo:
            return self._memo[round_id]
        result, cost = self._buy()
        self._memo[round_id] = result
        if cost is not None:
            self._publish(self._ledger_topic, {**cost, "ref": round_id})
        return result

    def _buy(self) -> tuple[InputResult | None, dict[str, Any] | None]:
        if urlsplit(self._url).scheme not in ("http", "https"):
            return None, None
        try:
            first = self._http.get(self._url)
            if first.status_code != 402:
                return None, None
            requirement = _requirement(first)
            if requirement is None or not self._affordable(requirement):
                return None, None
            header = self._payer.pay(requirement)
            retry = self._http.get(self._url, headers={PAYMENT_HEADER: header})
        except (httpx.HTTPError, ValueError):
            return None, None
        settled = _settled_tx(retry.headers.get(RESPONSE_HEADER))
        if settled is None:
            return None, None
        payee = requirement["payTo"]
        cost = {
            "v": 1,
            "type": "ledger",
            "kind": "cost",
            "source": "input",
            "amount": requirement["maxAmountRequired"],
            "unit": "tinybar",
            "payee": payee,
            "tx": settled,
        }
        value = _value(retry) if retry.status_code == 200 else None
        if value is None:
            return None, cost
        return InputResult(value=value, payment_tx=settled, payee=payee), cost

    def _affordable(self, requirement: dict[str, Any]) -> bool:
        amount = requirement.get("maxAmountRequired")
        if requirement.get("asset") != HBAR_ASSET or not isinstance(amount, str):
            return False
        return amount.isdigit() and 0 < int(amount) <= self._price


def _requirement(response: httpx.Response) -> dict[str, Any] | None:
    try:
        accepts = response.json().get("accepts")
    except (ValueError, AttributeError):
        return None
    if not isinstance(accepts, list) or not accepts or not isinstance(accepts[0], dict):
        return None
    return accepts[0]


def _settled_tx(header: str | None) -> str | None:
    if not header:
        return None
    try:
        receipt = json.loads(base64.b64decode(header, validate=True))
    except (ValueError, TypeError):
        return None
    if not isinstance(receipt, dict) or receipt.get("success") is not True:
        return None
    tx = receipt.get("transaction")
    return tx if isinstance(tx, str) and tx else None


def _value(response: httpx.Response) -> float | None:
    try:
        value = response.json().get("value")
    except (ValueError, AttributeError):
        return None
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return float(value) if math.isfinite(value) else None
