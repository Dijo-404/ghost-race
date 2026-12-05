import os
import threading
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import Engine, inspect, text

from ghost.db import init_schema, make_engine, metadata
from ghost.refunds import RefundHeld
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


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 5, 10, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def timed_vault(clock: Clock) -> Iterator[Vault]:
    engine: Engine = make_engine(os.environ.get("GHOST_TEST_DATABASE_URL") or "sqlite:///:memory:")
    metadata.drop_all(engine)
    init_schema(engine)
    yield Vault(engine, clock=clock, lease=timedelta(seconds=60))
    engine.dispose()


def test_reserve_refund_is_idempotent_and_completes(vault: Vault) -> None:
    first = vault.reserve_refund("f-9", "0.0.77", "50000000", "0.0.G@1.0")
    assert first == RefundRecord("f-9", "0.0.77", "50000000", "0.0.G@1.0")

    vault.complete_refund("f-9", "0.0.77", "0.0.5@1.2")
    vault.complete_refund("f-9", "0.0.77", "0.0.5@9.9")
    vault.set_refund_ledger("f-9", "0.0.77", 3)
    done = vault.reserve_refund("f-9", "0.0.77", "50000000", "0.0.G@2.0")
    assert done.tx == "0.0.5@1.2"
    assert done.tx_id == "0.0.G@1.0"


def test_refund_ledger_seq_is_set_once(vault: Vault) -> None:
    vault.reserve_refund("r-3", "0.0.8", "10", "0.0.G@1.0")
    vault.complete_refund("r-3", "0.0.8", "0.0.G@1.0")
    vault.set_refund_ledger("r-3", "0.0.8", 7)
    vault.set_refund_ledger("r-3", "0.0.8", 8)
    row = vault.reserve_refund("r-3", "0.0.8", "10", "0.0.G@2.0")
    assert row.ledger_seq == 7


def test_held_refund_refuses_a_second_reserve(timed_vault: Vault) -> None:
    timed_vault.reserve_refund("r-4", "0.0.9", "10", "0.0.G@1.0")
    with pytest.raises(RefundHeld):
        timed_vault.reserve_refund("r-4", "0.0.9", "10", "0.0.G@2.0")


def test_expired_lease_is_taken_over_with_the_original_tx_id(
    timed_vault: Vault, clock: Clock
) -> None:
    timed_vault.reserve_refund("r-5", "0.0.9", "10", "0.0.G@1.0")
    clock.now += timedelta(seconds=59)
    with pytest.raises(RefundHeld):
        timed_vault.reserve_refund("r-5", "0.0.9", "10", "0.0.G@2.0")

    clock.now += timedelta(seconds=1)
    row = timed_vault.reserve_refund("r-5", "0.0.9", "10", "0.0.G@3.0")
    assert row.tx_id == "0.0.G@1.0"
    assert row.tx is None


def test_paid_refund_without_ledger_stays_held_until_lease_ends(
    timed_vault: Vault, clock: Clock
) -> None:
    timed_vault.reserve_refund("r-6", "0.0.9", "10", "0.0.G@1.0")
    timed_vault.complete_refund("r-6", "0.0.9", "0.0.G@1.0")
    with pytest.raises(RefundHeld):
        timed_vault.reserve_refund("r-6", "0.0.9", "10", "0.0.G@2.0")

    clock.now += timedelta(seconds=60)
    row = timed_vault.reserve_refund("r-6", "0.0.9", "10", "0.0.G@3.0")
    assert (row.tx, row.ledger_seq) == ("0.0.G@1.0", None)


def test_completed_refund_is_returned_once_ledger_is_set(timed_vault: Vault) -> None:
    timed_vault.reserve_refund("r-6", "0.0.9", "10", "0.0.G@1.0")
    timed_vault.complete_refund("r-6", "0.0.9", "0.0.G@1.0")
    timed_vault.set_refund_ledger("r-6", "0.0.9", 4)
    row = timed_vault.reserve_refund("r-6", "0.0.9", "10", "0.0.G@2.0")
    assert (row.tx, row.ledger_seq) == ("0.0.G@1.0", 4)


def test_released_refund_retries_at_once_with_the_stored_tx_id(timed_vault: Vault) -> None:
    timed_vault.reserve_refund("r-11", "0.0.9", "10", "0.0.G@1.0")
    timed_vault.release_refund("r-11", "0.0.9", "0.0.G@1.0")
    row = timed_vault.reserve_refund("r-11", "0.0.9", "10", "0.0.G@2.0")
    assert (row.tx, row.tx_id) == (None, "0.0.G@1.0")


def test_release_refund_ignores_other_tx_ids_and_paid_refunds(timed_vault: Vault) -> None:
    timed_vault.reserve_refund("r-12", "0.0.9", "10", "0.0.G@1.0")
    timed_vault.release_refund("r-12", "0.0.9", "0.0.G@9.0")
    with pytest.raises(RefundHeld):
        timed_vault.reserve_refund("r-12", "0.0.9", "10", "0.0.G@2.0")

    timed_vault.complete_refund("r-12", "0.0.9", "0.0.G@1.0")
    timed_vault.release_refund("r-12", "0.0.9", "0.0.G@1.0")
    with pytest.raises(RefundHeld):
        timed_vault.reserve_refund("r-12", "0.0.9", "10", "0.0.G@3.0")


def test_refund_amount_is_immutable_across_retries(vault: Vault) -> None:
    vault.reserve_refund("r-7", "0.0.9", "50", "0.0.G@1.0")
    vault.complete_refund("r-7", "0.0.9", "0.0.G@1.0")
    vault.set_refund_ledger("r-7", "0.0.9", 5)
    row = vault.reserve_refund("r-7", "0.0.9", "1", "0.0.G@2.0")
    assert row.amount_tinybar == "50"


def test_concurrent_reserve_refund_lets_exactly_one_proceed(vault: Vault) -> None:
    barrier = threading.Barrier(8)
    proceeded: list[str] = []
    held: list[str] = []
    lock = threading.Lock()

    def attempt(n: int) -> None:
        barrier.wait()
        try:
            row = vault.reserve_refund("r-8", "0.0.9", "10", f"0.0.G@{n}.0")
        except RefundHeld:
            with lock:
                held.append(f"0.0.G@{n}.0")
        else:
            with lock:
                proceeded.append(row.tx_id)

    threads = [threading.Thread(target=attempt, args=(n,)) for n in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(proceeded) == 1
    assert len(held) == 7
    assert len(set(proceeded)) == 1


def test_replace_tx_id_only_while_unpaid_and_matching(timed_vault: Vault, clock: Clock) -> None:
    timed_vault.reserve_refund("r-9", "0.0.9", "10", "0.0.G@1.0")
    assert timed_vault.replace_refund_tx_id("r-9", "0.0.9", "0.0.G@0.0", "0.0.G@2.0") is False

    clock.now += timedelta(seconds=60)
    assert timed_vault.replace_refund_tx_id("r-9", "0.0.9", "0.0.G@1.0", "0.0.G@2.0") is True
    assert timed_vault.replace_refund_tx_id("r-9", "0.0.9", "0.0.G@1.0", "0.0.G@3.0") is False
    assert timed_vault.reserve_refund("r-9", "0.0.9", "10", "0.0.G@4.0").tx_id == "0.0.G@2.0"

    timed_vault.complete_refund("r-9", "0.0.9", "0.0.G@2.0")
    assert timed_vault.replace_refund_tx_id("r-9", "0.0.9", "0.0.G@2.0", "0.0.G@5.0") is False


def test_replace_tx_id_refuses_a_paid_refund(vault: Vault) -> None:
    vault.reserve_refund("r-10", "0.0.9", "10", "0.0.G@1.0")
    vault.complete_refund("r-10", "0.0.9", "0.0.G@1.0")
    vault.set_refund_ledger("r-10", "0.0.9", 6)
    assert vault.replace_refund_tx_id("r-10", "0.0.9", "0.0.G@1.0", "0.0.G@2.0") is False
    assert vault.reserve_refund("r-10", "0.0.9", "10", "0.0.G@3.0").tx == "0.0.G@1.0"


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


@pytest.fixture(params=["sqlite", "env"])
def migration_engine(request: pytest.FixtureRequest, tmp_path) -> Iterator[Engine]:
    if request.param == "env":
        url = os.environ.get("GHOST_TEST_DATABASE_URL")
        if not url:
            pytest.skip("GHOST_TEST_DATABASE_URL not set")
    else:
        url = f"sqlite:///{tmp_path / 'migrate.db'}"
    engine = make_engine(url)
    metadata.drop_all(engine)
    yield engine
    engine.dispose()


def _create_old_refunds(engine: Engine, values: str) -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE refunds (round_id TEXT NOT NULL, account TEXT NOT NULL, "
                "amount_tinybar TEXT NOT NULL, tx TEXT, ledger_seq INTEGER, "
                "PRIMARY KEY (round_id, account))"
            )
        )
        conn.execute(
            text(
                "INSERT INTO refunds (round_id, account, amount_tinybar, tx, ledger_seq) "
                f"VALUES ({values})"
            )
        )


def test_init_schema_upgrades_old_refunds_table(migration_engine: Engine) -> None:
    _create_old_refunds(migration_engine, "'r-old', '0.0.9', '10', '0.0.5@1.2', 7")

    init_schema(migration_engine)
    columns = {col["name"] for col in inspect(migration_engine).get_columns("refunds")}
    assert {"tx_id", "held_until"} <= columns

    row = Vault(migration_engine).reserve_refund("r-old", "0.0.9", "10", "0.0.G@1.0")
    assert row.tx == "0.0.5@1.2"
    assert row.tx_id is None


def test_init_schema_adopts_tx_id_for_unpaid_legacy_row(migration_engine: Engine) -> None:
    _create_old_refunds(migration_engine, "'r-legacy', '0.0.9', '10', NULL, NULL")

    init_schema(migration_engine)
    init_schema(migration_engine)
    row = Vault(migration_engine).reserve_refund("r-legacy", "0.0.9", "10", "0.0.G@1.0")
    assert row.tx_id == "0.0.G@1.0"
    assert row.amount_tinybar == "10"


def test_get_vault_builds_one_cached_vault_from_settings(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from ghost import vault as vault_module
    from ghost.config import get_settings

    url = f"sqlite:///{tmp_path / 'ghost.db'}"
    monkeypatch.setenv("GHOST_DATABASE_URL", url)
    get_settings.cache_clear()
    vault_module.get_vault.cache_clear()
    try:
        first = vault_module.get_vault()
        assert isinstance(first, Vault)
        assert vault_module.get_vault() is first
        assert first.put_if_absent(rec())[1] is True
    finally:
        vault_module.get_vault.cache_clear()
        get_settings.cache_clear()
