import json

import pytest

from ghost.config import Settings
from ghost.identity import identity_document, link_record, pay_fee

TOPICS = {"commits": "0.0.5001", "rounds": "0.0.5002", "ledger": "0.0.5003"}
SECRET = "test-key-do-not-leak"


class RecordingTransferer:
    def __init__(self) -> None:
        self.sends: list[tuple[str, int, str]] = []
        self.minted = 0

    def new_tx_id(self) -> str:
        self.minted += 1
        return "0.0.1234@1700000000.000000001"

    def send_hbar(self, to_account: str, tinybar: int, tx_id: str) -> str:
        self.sends.append((to_account, tinybar, tx_id))
        return tx_id


def test_identity_document_has_account_ens_and_three_topics() -> None:
    doc = identity_document("0.0.1234", "ghost.eth", TOPICS)
    assert doc == {"account_id": "0.0.1234", "ens_name": "ghost.eth", "topics": TOPICS}


def test_identity_document_never_contains_the_private_key() -> None:
    settings = Settings(_env_file=None, ghost_account_id="0.0.1234", ghost_private_key=SECRET)
    doc = identity_document(settings.ghost_account_id, settings.ens_name, TOPICS)
    assert SECRET not in json.dumps(doc)


@pytest.mark.parametrize("account", ["", None])
def test_empty_account_id_raises(account) -> None:
    with pytest.raises(ValueError):
        identity_document(account or "", "ghost.eth", TOPICS)


@pytest.mark.parametrize("bad", [{**TOPICS, "rounds": ""}, {"commits": "0.0.5001"}])
def test_empty_or_missing_topic_raises(bad) -> None:
    with pytest.raises(ValueError):
        identity_document("0.0.1234", "ghost.eth", bad)


def test_link_record_starts_with_hedera_account() -> None:
    settings = Settings(_env_file=None, ghost_account_id="0.0.1234")
    assert link_record(settings) == {"hedera.account": "0.0.1234"}


def test_link_record_refuses_empty_account() -> None:
    with pytest.raises(ValueError):
        link_record(Settings(_env_file=None, ghost_account_id=""))


def test_pay_fee_sends_once_with_the_minted_tx_id() -> None:
    fake = RecordingTransferer()
    tx_id = pay_fee(fake, "0.0.9999", 50_000_000)
    assert tx_id == "0.0.1234@1700000000.000000001"
    assert fake.minted == 1
    assert fake.sends == [("0.0.9999", 50_000_000, tx_id)]


@pytest.mark.parametrize("tinybar", [0, -1])
def test_pay_fee_refuses_non_positive_amount(tinybar: int) -> None:
    fake = RecordingTransferer()
    with pytest.raises(ValueError):
        pay_fee(fake, "0.0.9999", tinybar)
    assert fake.sends == []
    assert fake.minted == 0
