from collections.abc import Mapping

from ghost.config import Settings
from ghost.refunds import Transferer

TOPIC_KEYS = ("commits", "rounds", "ledger")


def identity_document(ghost_account_id: str, ens_name: str, topics: Mapping[str, str]) -> dict:
    if not ghost_account_id:
        raise ValueError("ghost_account_id is required")
    try:
        picked = {key: topics[key] for key in TOPIC_KEYS}
    except KeyError as exc:
        raise ValueError(f"missing topic {exc.args[0]}") from exc
    if not all(picked.values()):
        raise ValueError("topic ids must not be empty")
    return {"account_id": ghost_account_id, "ens_name": ens_name, "topics": picked}


def link_record(settings: Settings) -> dict:
    if not settings.ghost_account_id:
        raise ValueError("ghost_account_id is required")
    return {"hedera.account": settings.ghost_account_id}


def pay_fee(transferer: Transferer, to_account: str, tinybar: int) -> str:
    if tinybar <= 0:
        raise ValueError("fee must be positive")
    tx_id = transferer.new_tx_id()
    transferer.send_hbar(to_account, tinybar, tx_id)
    return tx_id
