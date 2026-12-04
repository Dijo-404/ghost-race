# ghost

Python FastAPI service. It holds the ghost's plans and salts until reveal, posts commits and reveals to the commits topic, generates Ghost's Fortune claims, and pays refunds from the ghost account. `settlement` and `api` call it with the internal token.

## Run and test

```bash
cd services/ghost
uv sync
GHOST_DATABASE_URL=postgresql+psycopg://postgres:postgres@localhost:5432/ghost_vault \
  uv run uvicorn ghost.app:create_app --factory --port 8001   # GET http://localhost:8001/health
uv run pytest
uv run ruff check
```

Settings load from the repo-root `.env`, then `services/ghost/.env` (see `.env.example`). Local runs and Compose are described in [docs/run.md](../../docs/run.md).

`GHOST_DATABASE_URL` is the vault. The default in `src/ghost/config.py` is a SQLite file; use a Postgres URL, as Compose does.

## Routes

Every route needs `x-internal-token: $INTERNAL_TOKEN`, except `GET /health`, which is public (`PUBLIC = True` in `src/ghost/routes/health.py`). An unset `INTERNAL_TOKEN` rejects every call.

| Method and path | Module | What it does |
| --- | --- | --- |
| `GET /health` | `routes/health.py` | Liveness, public |
| `POST /commit` | `routes/rounds.py` | Draws plan and salt, stores them in the vault, posts `commit` to the commits topic. Idempotent per round ID |
| `POST /reveal` | `routes/rounds.py` | Asks `settlement` for the swap, then posts `reveal` with the plan, salt and swap transaction |
| `POST /fortunes` | `routes/fortunes.py` | Seals a Ghost's Fortune claim |
| `POST /fortunes/{id}/reveal` | `routes/fortunes.py` | Reveals a Ghost's Fortune |
| `POST /refunds` | `routes/refunds.py` | Pays a refund from the ghost account and writes the cost entry to the ledger topic. Idempotent per round and account |

Errors use `{"error":{"code","message"}}`, raised as `ApiError` (`src/ghost/errors.py`).

## Folder map

- `src/ghost/app.py`: `create_app()`, mounts every router in `routes/`.
- `src/ghost/config.py`: settings from env (`get_settings()`, cached).
- `src/ghost/auth.py`: internal token dependency.
- `src/ghost/errors.py`: `ApiError` and its handlers.
- `src/ghost/db.py`: SQLAlchemy engine for the vault.
- `src/ghost/vault.py`: plan and salt storage until reveal.
- `src/ghost/seal.py`: commitment hashing. The hash rules are fixed by `docs/contracts/protocol.md` and `docs/test-vectors.json`.
- `src/ghost/hcs.py`: Hedera Consensus Service posting.
- `src/ghost/swap.py`: client for `settlement` `POST /internal/swap`.
- `src/ghost/prices.py`: client for `settlement` `GET /internal/prices`. Ghost never calls Uniswap.
- `src/ghost/refunds.py`: refund logic and its ledger entry.
- `src/ghost/brain/`: decision logic. `momentum.py` and `plan.py` build the plan; `coefficients.json` holds its parameters.
- `src/ghost/fortune/`: claim generation (`claim.py`, `jokes.py`).
- `tests/`: pytest suite.

## Add a route module

1. Create `src/ghost/routes/<name>.py` with a module-level `router = APIRouter()`.
2. Add routes and raise `ApiError(status, code, message)` for failures.
3. Nothing else changes: `create_app` mounts it behind the token. Set `PUBLIC = True` only for routes with no auth.
4. Add `tests/test_<name>.py` with a `TestClient` on `create_app()`.
