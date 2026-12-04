import os
import threading
from collections.abc import Iterator

import pytest
from sqlalchemy import Engine

from ghost.db import init_schema, make_engine, metadata
from ghost.vault import RefundRecord, SecretRecord, Vault


@pytest.fixture
def vault() -> Iterator[Vault]:
    engine: Engine = make_engine(os.environ.get("GHOST_TEST_DATABASE_URL") or "sqlite:///:memory:")
    metadata.drop_all(engine)
    init_schema(engine)
    yield Vault(engine)
    engine.dispose()


def rec(salt: str = "salt-a", id: str = "r-1") -> SecretRecord:
    return SecretRecord(id=id, game="race", plan_json='{"dir":"UP"}', salt=salt)


def test_second_put_if_absent_keeps_the_first_record(vault: Vault) -> None:
    first, inserted = vault.put_if_absent(rec("salt-a"))
    assert inserted is True

    second, inserted_again = vault.put_if_absent(rec("salt-b", id="r-1"))
    assert inserted_again is False
    assert second == first
    assert vault.get("r-1") == first


def test_concurrent_put_if_absent_inserts_once(vault: Vault) -> None:
    barrier = threading.Barrier(8)
    results: list[bool] = []
    lock = threading.Lock()

    def attempt(n: int) -> None:
        barrier.wait()
        _, inserted = vault.put_if_absent(rec(f"salt-{n}"))
        with lock:
            results.append(inserted)

    threads = [threading.Thread(target=attempt, args=(n,)) for n in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert results.count(True) == 1
    assert len(results) == 8


def test_unpublished_commit_is_returned_and_can_be_set_later(vault: Vault) -> None:
    stored, _ = vault.put_if_absent(rec("salt-a"))
    loaded = vault.get("r-1")
    assert loaded is not None and loaded.commit_seq is None

    assert vault.set_commit("r-1", 42, "2026-12-04T10:00:00Z") is True
    after = vault.get("r-1")
    assert after is not None
    assert after.commit_seq == 42
    assert after.commit_ts == "2026-12-04T10:00:00Z"
    assert after.salt == stored.salt == "salt-a"


def test_set_once_fields_refuse_second_write(vault: Vault) -> None:
    vault.put_if_absent(rec())
    vault.set_commit("r-1", 1, "t1")
    assert vault.set_commit("r-1", 2, "t2") is False

    assert vault.mark_swap_attempt("r-1", "a1") is True
    assert vault.mark_swap_attempt("r-1", "a2") is False

    assert vault.set_reveal("r-1", 10, "v1", "0xabc", None) is True
    assert vault.set_reveal("r-1", 11, "v2", "0xdef", "not_planned") is False

    stored = vault.get("r-1")
    assert stored is not None
    assert (stored.commit_seq, stored.commit_ts) == (1, "t1")
    assert stored.swap_attempted_at == "a1"
    assert (stored.reveal_seq, stored.revealed_at, stored.swap_tx, stored.swap_error) == (
        10,
        "v1",
        "0xabc",
        None,
    )


def test_missing_secret_returns_none(vault: Vault) -> None:
    assert vault.get("nope") is None
    assert vault.set_commit("nope", 1, "t") is False


def test_salt_is_hidden_from_repr() -> None:
    text = repr(rec("super-secret-salt"))
    assert "super-secret-salt" not in text
    assert "r-1" in text


def test_reserve_refund_is_idempotent_and_completes(vault: Vault) -> None:
    first, inserted = vault.reserve_refund("f-9", "0.0.77", "50000000")
    assert inserted is True
    assert first == RefundRecord("f-9", "0.0.77", "50000000")

    second, inserted_again = vault.reserve_refund("f-9", "0.0.77", "1")
    assert inserted_again is False
    assert second == first

    vault.complete_refund("f-9", "0.0.77", "0.0.5@1.2")
    vault.complete_refund("f-9", "0.0.77", "0.0.5@9.9")
    done, _ = vault.reserve_refund("f-9", "0.0.77", "50000000")
    assert done.tx == "0.0.5@1.2"


def test_refund_ledger_seq_is_set_once(vault: Vault) -> None:
    vault.reserve_refund("r-3", "0.0.8", "10")
    vault.set_refund_ledger("r-3", "0.0.8", 7)
    vault.set_refund_ledger("r-3", "0.0.8", 8)
    row, _ = vault.reserve_refund("r-3", "0.0.8", "10")
    assert row.ledger_seq == 7


def test_swap_result_is_write_once(vault: Vault) -> None:
    vault.put_if_absent(rec())
    assert vault.set_swap_result("r-1", None, None) is False
    assert vault.set_swap_result("r-1", "0xabc", None) is True
    assert vault.set_swap_result("r-1", "0xdef", None) is False
    assert vault.set_swap_result("r-1", None, "not_planned") is False

    stored = vault.get("r-1")
    assert stored is not None
    assert (stored.swap_tx, stored.swap_error) == ("0xabc", None)


def test_swap_result_error_is_write_once(vault: Vault) -> None:
    vault.put_if_absent(rec())
    assert vault.set_swap_result("r-1", None, "settlement_unreachable") is True
    assert vault.set_swap_result("r-1", "0xabc", None) is False
    stored = vault.get("r-1")
    assert stored is not None
    assert (stored.swap_tx, stored.swap_error) == (None, "settlement_unreachable")


def test_swap_result_for_missing_round_is_false(vault: Vault) -> None:
    assert vault.set_swap_result("nope", "0xabc", None) is False
