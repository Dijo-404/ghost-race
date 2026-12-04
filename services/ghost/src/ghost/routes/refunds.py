import re
from collections.abc import Callable
from datetime import datetime
from functools import lru_cache
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, Depends
from pydantic import BaseModel

from ghost.config import Settings, get_settings
from ghost.errors import ApiError
from ghost.hcs import HcsPublisher, get_publisher
from ghost.refunds import (
    TX_VALID_SECONDS,
    RefundHeld,
    RefundRow,
    Transferer,
    get_clock,
    get_transferer,
    refund_cap,
    tx_expired,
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


def _mirror_json(http: httpx.Client, url: str) -> Any:
    try:
        response = http.get(url)
    except httpx.HTTPError as exc:
        raise ApiError(502, "UPSTREAM_UNAVAILABLE", "could not read the mirror node") from exc
    if response.status_code == 404:
        return None
    if response.status_code != 200:
        raise ApiError(502, "UPSTREAM_UNAVAILABLE", "could not read the mirror node")
    try:
        return response.json()
    except ValueError as exc:
        raise ApiError(502, "UPSTREAM_UNAVAILABLE", "unreadable mirror node response") from exc


def _mirror_state(http: httpx.Client, mirror_url: str, tx_id: str) -> str:
    url = f"{mirror_url.rstrip('/')}/api/v1/transactions/{tx_id_dashed(tx_id)}"
    data = _mirror_json(http, url)
    if data is None:
        return "absent"
    try:
        results = [item["result"] for item in data["transactions"]]
    except (KeyError, TypeError) as exc:
        raise ApiError(502, "UPSTREAM_UNAVAILABLE", "unreadable mirror node response") from exc
    if "SUCCESS" in results:
        return "landed"
    return "failed" if results else "absent"


def _mirror_past_validity(http: httpx.Client, mirror_url: str, tx_id: str) -> bool:
    # Mirror ingest past the ID's validity proves an unseen ID can no longer land.
    data = _mirror_json(http, f"{mirror_url.rstrip('/')}/api/v1/blocks?limit=1&order=desc")
    try:
        consensus_end = data["blocks"][0]["consensus_end"]
        head = int(consensus_end.split(".")[0])
    except (KeyError, IndexError, TypeError, ValueError, AttributeError) as exc:
        raise ApiError(502, "UPSTREAM_UNAVAILABLE", "unreadable mirror node response") from exc
    valid_start = int(tx_id.split("@")[1].split(".")[0])
    return head > valid_start + TX_VALID_SECONDS


def _send(vault: Vault, transferer: Transferer, row: RefundRow, tx_id: str) -> None:
    try:
        transferer.send_hbar(row.account, int(row.amount_tinybar), tx_id)
    except Exception as exc:
        # Hedera rejects a repeated ID that already reached consensus, so a retry cannot pay twice.
        vault.release_refund(row.round_id, row.account, tx_id)
        raise ApiError(503, "UPSTREAM_UNAVAILABLE", "refund transfer failed") from exc


def _pay(
    vault: Vault,
    transferer: Transferer,
    http: httpx.Client,
    mirror_url: str,
    clock: Callable[[], datetime],
    row: RefundRow,
) -> str:
    try:
        state = _mirror_state(http, mirror_url, row.tx_id)
        expired = tx_expired(row.tx_id, clock())
        if state == "absent" and expired and not _mirror_past_validity(http, mirror_url, row.tx_id):
            raise ApiError(502, "UPSTREAM_UNAVAILABLE", "mirror node is behind the refund")
    except ApiError:
        vault.release_refund(row.round_id, row.account, row.tx_id)
        raise
    if state == "landed":
        return row.tx_id
    tx_id = row.tx_id
    # A failed consensus burns its ID; an unseen ID past its validity cannot land any more.
    if state == "failed" or (state == "absent" and expired):
        tx_id = transferer.new_tx_id()
        if not vault.replace_refund_tx_id(row.round_id, row.account, row.tx_id, tx_id):
            raise ApiError(
                409, "REFUND_PENDING", "a refund for this round and account is in flight"
            )
    _send(vault, transferer, row, tx_id)
    return tx_id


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
    clock: Annotated[Callable[[], datetime], Depends(get_clock)],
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
        tx = _pay(vault, transferer, http, settings.mirror_node_url, clock, row)

    if row.ledger_seq is None:
        try:
            seq = _publish_ledger(publisher, settings.topic_ledger, row, tx)
        except ApiError:
            # Unset tx lets the next call find the transfer on the mirror and skip the send.
            vault.release_refund(row.round_id, row.account, tx)
            raise
        vault.complete_refund(row.round_id, row.account, tx)
        vault.set_refund_ledger(row.round_id, row.account, seq)
    return {"tx": tx}
