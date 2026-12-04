import re
from functools import lru_cache
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends
from pydantic import BaseModel

from ghost.config import Settings, get_settings
from ghost.errors import ApiError
from ghost.hcs import HcsPublisher, get_publisher
from ghost.refunds import (
    RefundHeld,
    RefundRow,
    Transferer,
    get_transferer,
    refund_cap,
    tx_id_dashed,
)
from ghost.vault import Vault, get_vault

router = APIRouter()

REASONS = {"player_beats_ghost", "void_round", "late_entry", "fortune_seal_failed"}
ACCOUNT = re.compile(r"0\.0\.([0-9]+)")
AMOUNT = re.compile(r"[0-9]+")
MIRROR_TIMEOUT_SECONDS = 10


class RefundBody(BaseModel):
    roundId: str
    account: str
    amountTinybar: str
    reason: str


@lru_cache
def get_mirror_http() -> httpx.Client:
    return httpx.Client(timeout=MIRROR_TIMEOUT_SECONDS)


def _invalid() -> ApiError:
    return ApiError(422, "invalid_request", "request failed validation")


def _check(body: RefundBody, cap: int) -> tuple[str, str]:
    if not body.roundId.startswith(("r-", "f-")):
        raise _invalid()
    account = ACCOUNT.fullmatch(body.account)
    amount = AMOUNT.fullmatch(body.amountTinybar)
    if account is None or amount is None:
        raise _invalid()
    tinybar = int(amount.group())
    if not 0 < tinybar <= cap or body.reason not in REASONS:
        raise _invalid()
    # Canonical forms keep the idempotency key and the ledger amount unique per refund.
    return f"0.0.{int(account.group(1))}", str(tinybar)


def _landed(http: httpx.Client, mirror_url: str, tx_id: str) -> bool:
    url = f"{mirror_url.rstrip('/')}/api/v1/transactions/{tx_id_dashed(tx_id)}"
    try:
        response = http.get(url)
    except httpx.HTTPError as exc:
        raise ApiError(502, "UPSTREAM_UNAVAILABLE", "could not read the mirror node") from exc
    if response.status_code == 404:
        return False
    if response.status_code != 200:
        raise ApiError(502, "UPSTREAM_UNAVAILABLE", "could not read the mirror node")
    try:
        results = [item["result"] for item in response.json()["transactions"]]
    except (ValueError, KeyError, TypeError) as exc:
        raise ApiError(502, "UPSTREAM_UNAVAILABLE", "unreadable mirror node response") from exc
    if "SUCCESS" in results:
        return True
    if results:
        raise ApiError(502, "UPSTREAM_UNAVAILABLE", "refund transaction did not succeed")
    return False


def _send(transferer: Transferer, row: RefundRow) -> None:
    try:
        transferer.send_hbar(row.account, int(row.amount_tinybar), row.tx_id)
    except Exception as exc:
        raise ApiError(503, "UPSTREAM_UNAVAILABLE", "refund transfer failed") from exc


def _publish_ledger(publisher: HcsPublisher, topic: str, row: RefundRow, tx: str) -> int:
    body = {
        "v": 1,
        "type": "ledger",
        "kind": "cost",
        "source": "refund",
        "amount": row.amount_tinybar,
        "unit": "tinybar",
        "payee": row.account,
        "tx": tx,
        "ref": row.round_id,
    }
    try:
        return publisher.publish(topic, body).sequence
    except Exception as exc:
        raise ApiError(502, "UPSTREAM_UNAVAILABLE", "could not publish the refund ledger") from exc


@router.post("/refunds")
def refund(
    body: RefundBody,
    vault: Annotated[Vault, Depends(get_vault)],
    transferer: Annotated[Transferer, Depends(get_transferer)],
    publisher: Annotated[HcsPublisher, Depends(get_publisher)],
    settings: Annotated[Settings, Depends(get_settings)],
    http: Annotated[httpx.Client, Depends(get_mirror_http)],
) -> dict[str, str]:
    account, amount = _check(body, refund_cap(body.roundId, settings))
    try:
        row = vault.reserve_refund(body.roundId, account, amount, transferer.new_tx_id())
    except RefundHeld:
        raise ApiError(
            409, "REFUND_PENDING", "a refund for this round and account is in flight"
        ) from None

    tx = row.tx
    if tx is None:
        # A landed send with no recorded tx must not be sent again: Hedera rejects the reused ID.
        if _landed(http, settings.mirror_node_url, row.tx_id):
            tx = row.tx_id
        else:
            _send(transferer, row)
            tx = row.tx_id
        vault.complete_refund(row.round_id, row.account, tx)

    if row.ledger_seq is None:
        seq = _publish_ledger(publisher, settings.topic_ledger, row, tx)
        vault.set_refund_ledger(row.round_id, row.account, seq)
    return {"tx": tx}
