from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import lru_cache
from typing import Annotated, Protocol

from fastapi import Depends
from hiero_sdk_python import (
    AccountId,
    Client,
    Hbar,
    Network,
    PrivateKey,
    ResponseCode,
    TransactionId,
    TransferTransaction,
)

from ghost.config import Settings, get_settings
from ghost.errors import ApiError

TX_VALID_SECONDS = 120
MIRROR_GRACE_SECONDS = 60


class RefundHeld(Exception):
    """Another call holds the refund row for this round and account."""


@dataclass(frozen=True)
class RefundRow:
    round_id: str
    account: str
    amount_tinybar: str
    tx_id: str
    tx: str | None = None
    ledger_seq: int | None = None


class Transferer(Protocol):
    def new_tx_id(self) -> str: ...

    def send_hbar(self, to_account: str, tinybar: int, tx_id: str) -> str: ...


def refund_cap(round_id: str, settings: Settings | None = None) -> int:
    settings = settings or get_settings()
    fee = settings.fortune_fee_tinybar if round_id.startswith("f-") else settings.entry_fee_tinybar
    if not fee.isdigit():
        raise ApiError(503, "UPSTREAM_UNAVAILABLE", "refund cap is not configured")
    return int(fee)


def tx_id_dashed(tx_id: str) -> str:
    # Mirror Node REST paths use the dashed form of a transaction ID.
    account, stamp = tx_id.split("@")
    seconds, nanos = stamp.split(".")
    return f"{account}-{seconds}-{nanos}"


def tx_expired(tx_id: str, now: datetime) -> bool:
    # The grace covers mirror lag, so a late consensus is not paid again under a new ID.
    valid_start = int(tx_id.split("@")[1].split(".")[0])
    return now.timestamp() > valid_start + TX_VALID_SECONDS + MIRROR_GRACE_SECONDS


def get_clock() -> Callable[[], datetime]:
    return lambda: datetime.now(UTC)


class HederaTransferer:
    def __init__(self, network: str, account_id: str, private_key: str) -> None:
        self._network = network
        self._account_id = account_id
        self._account = AccountId.from_string(account_id)
        self._key = PrivateKey.from_string_ecdsa(private_key)
        self._client: Client | None = None

    def new_tx_id(self) -> str:
        start = TransactionId.generate(self._account).valid_start
        return f"{self._account_id}@{start.seconds}.{start.nanos:09d}"

    def send_hbar(self, to_account: str, tinybar: int, tx_id: str) -> str:
        tx = (
            TransferTransaction()
            .add_hbar_transfer(self._account, Hbar.from_tinybars(-tinybar))
            .add_hbar_transfer(AccountId.from_string(to_account), Hbar.from_tinybars(tinybar))
            .set_transaction_id(TransactionId.from_string(tx_id))
        )
        receipt = tx.execute(self._operator_client())
        if receipt.status != ResponseCode.SUCCESS:
            status = ResponseCode(receipt.status).name
            raise RuntimeError(f"transfer {tx_id} reached consensus with {status}")
        return tx_id

    def _operator_client(self) -> Client:
        if self._client is None:
            self._client = Client(Network(self._network))
            self._client.set_operator(self._account, self._key)
        return self._client


@lru_cache
def _hedera_transferer(network: str, account_id: str, private_key: str) -> HederaTransferer:
    return HederaTransferer(network, account_id, private_key)


def get_transferer(settings: Annotated[Settings, Depends(get_settings)]) -> Transferer:
    return _hedera_transferer(
        settings.hedera_network, settings.ghost_account_id, settings.ghost_private_key
    )
