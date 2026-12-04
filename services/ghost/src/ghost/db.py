from sqlalchemy import Column, Engine, Integer, MetaData, Table, Text, create_engine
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
    Column("tx", Text),
    Column("ledger_seq", Integer),
)


def make_engine(url: str | None = None) -> Engine:
    url = url or get_settings().ghost_database_url
    parsed = make_url(url)
    if parsed.get_backend_name() == "sqlite" and parsed.database in (None, ":memory:"):
        return create_engine(url, poolclass=StaticPool, connect_args={"check_same_thread": False})
    return create_engine(url)


def init_schema(engine: Engine) -> None:
    metadata.create_all(engine)
