import threading
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field
from functools import lru_cache
from typing import Any

from sqlalchemy import ColumnElement, Connection, Engine, select, update
from sqlalchemy.dialects import postgresql, sqlite

from ghost.db import init_schema, make_engine, refunds, secrets

_INSERT: dict[str, Any] = {"sqlite": sqlite.insert, "postgresql": postgresql.insert}


@dataclass(frozen=True)
class SecretRecord:
    id: str
    game: str
    plan_json: str
    salt: str = field(repr=False)
    commit_seq: int | None = None
    commit_ts: str | None = None
    revealed_at: str | None = None
    reveal_seq: int | None = None
    swap_tx: str | None = None
    swap_error: str | None = None
    swap_attempted_at: str | None = None


@dataclass(frozen=True)
class RefundRecord:
    round_id: str
    account: str
    amount_tinybar: str
    tx: str | None = None
    ledger_seq: int | None = None


class Vault:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine
        self._insert = _INSERT[engine.dialect.name]
        self._lock = threading.Lock()

    @contextmanager
    def _tx(self) -> Iterator[Connection]:
        # StaticPool hands every thread the same connection, so transactions must not interleave.
        with self._lock, self._engine.begin() as conn:
            yield conn

    def put_if_absent(self, rec: SecretRecord) -> tuple[SecretRecord, bool]:
        with self._tx() as conn:
            stmt = (
                self._insert(secrets)
                .values(**asdict(rec))
                .on_conflict_do_nothing(index_elements=["id"])
                .returning(secrets.c.id)
            )
            inserted = conn.execute(stmt).first() is not None
            row = conn.execute(select(secrets).where(secrets.c.id == rec.id)).one()
        return SecretRecord(**row._mapping), inserted

    def get(self, id: str) -> SecretRecord | None:
        with self._tx() as conn:
            row = conn.execute(select(secrets).where(secrets.c.id == id)).one_or_none()
        return None if row is None else SecretRecord(**row._mapping)

    def set_commit(self, id: str, commit_seq: int, commit_ts: str) -> bool:
        return self._update_once(
            id,
            secrets.c.commit_seq.is_(None),
            commit_seq=commit_seq,
            commit_ts=commit_ts,
        )

    def mark_swap_attempt(self, id: str, at: str) -> bool:
        return self._update_once(id, secrets.c.swap_attempted_at.is_(None), swap_attempted_at=at)

    def set_swap_result(self, id: str, swap_tx: str | None, swap_error: str | None) -> bool:
        if swap_tx is None and swap_error is None:
            return False
        return self._update_once(
            id,
            secrets.c.swap_tx.is_(None) & secrets.c.swap_error.is_(None),
            swap_tx=swap_tx,
            swap_error=swap_error,
        )

    def set_reveal(
        self,
        id: str,
        reveal_seq: int,
        revealed_at: str,
        swap_tx: str | None,
        swap_error: str | None,
    ) -> bool:
        return self._update_once(
            id,
            secrets.c.reveal_seq.is_(None),
            reveal_seq=reveal_seq,
            revealed_at=revealed_at,
            swap_tx=swap_tx,
            swap_error=swap_error,
        )

    def reserve_refund(
        self, round_id: str, account: str, amount_tinybar: str
    ) -> tuple[RefundRecord, bool]:
        key = (refunds.c.round_id == round_id) & (refunds.c.account == account)
        with self._tx() as conn:
            stmt = (
                self._insert(refunds)
                .values(round_id=round_id, account=account, amount_tinybar=amount_tinybar)
                .on_conflict_do_nothing(index_elements=["round_id", "account"])
                .returning(refunds.c.round_id)
            )
            inserted = conn.execute(stmt).first() is not None
            row = conn.execute(select(refunds).where(key)).one()
        return RefundRecord(**row._mapping), inserted

    def complete_refund(self, round_id: str, account: str, tx: str) -> None:
        self._refund_set(round_id, account, refunds.c.tx, tx=tx)

    def set_refund_ledger(self, round_id: str, account: str, ledger_seq: int) -> None:
        self._refund_set(round_id, account, refunds.c.ledger_seq, ledger_seq=ledger_seq)

    def _update_once(self, id: str, unset: ColumnElement[bool], **values: Any) -> bool:
        stmt = update(secrets).where(secrets.c.id == id, unset).values(**values)
        with self._tx() as conn:
            return conn.execute(stmt).rowcount == 1

    def _refund_set(self, round_id: str, account: str, column: Any, **values: Any) -> None:
        stmt = (
            update(refunds)
            .where(
                refunds.c.round_id == round_id,
                refunds.c.account == account,
                column.is_(None),
            )
            .values(**values)
        )
        with self._tx() as conn:
            conn.execute(stmt)


@lru_cache
def get_vault() -> Vault:
    engine = make_engine()
    init_schema(engine)
    return Vault(engine)
