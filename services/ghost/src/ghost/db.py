from sqlalchemy import Column, Engine, Integer, MetaData, Table, Text, create_engine, inspect, text
from sqlalchemy.engine import make_url
from sqlalchemy.pool import StaticPool

from ghost.config import get_settings

metadata = MetaData()

secrets = Table(
    "secrets",
    metadata,
    Column("id", Text, primary_key=True),
    Column("game", Text, nullable=False),
    Column("plan_json", Text, nullable=False),
    Column("salt", Text, nullable=False),
    Column("commit_seq", Integer),
    Column("commit_ts", Text),
    Column("revealed_at", Text),
    Column("reveal_seq", Integer),
    Column("swap_tx", Text),
    Column("swap_error", Text),
    Column("swap_attempted_at", Text),
)

refunds = Table(
    "refunds",
    metadata,
    Column("round_id", Text, primary_key=True),
    Column("account", Text, primary_key=True),
    Column("amount_tinybar", Text, nullable=False),
    Column("tx_id", Text),
    Column("held_until", Text),
    Column("tx", Text),
    Column("ledger_seq", Integer),
)


def make_engine(url: str | None = None) -> Engine:
    url = url or get_settings().ghost_database_url
    parsed = make_url(url)
    if parsed.get_backend_name() == "sqlite" and parsed.database in (None, ":memory:"):
        return create_engine(url, poolclass=StaticPool, connect_args={"check_same_thread": False})
    return create_engine(url)


SCHEMA_LOCK = 7_340_117_301


def init_schema(engine: Engine) -> None:
    preparer = engine.dialect.identifier_preparer
    with engine.begin() as conn:
        if engine.dialect.name == "postgresql":
            conn.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": SCHEMA_LOCK})
        metadata.create_all(conn)
        for table in metadata.sorted_tables:
            present = {col["name"] for col in inspect(conn).get_columns(table.name)}
            for column in table.columns:
                if column.name in present:
                    continue
                kind = column.type.compile(dialect=engine.dialect)
                conn.execute(
                    text(
                        f"ALTER TABLE {preparer.quote(table.name)} "
                        f"ADD COLUMN {preparer.quote(column.name)} {kind}"
                    )
                )
