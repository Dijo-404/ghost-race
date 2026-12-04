# ghost

Python FastAPI service that seals race plans and Ghost's Fortune claims, publishes reveals to HCS, and pays refunds from the ghost account. Skeleton only: the routes below are planned, not built.

## Run and test

```bash
cd services/ghost
uv sync
uv run uvicorn ghost.app:create_app --factory --port 8001   # GET http://localhost:8001/health
uv run pytest
uv run ruff check
```

Settings load from the repo root `.env` then `services/ghost/.env` (see `.env.example`). Every route except `/health` needs header `x-internal-token: $INTERNAL_TOKEN`.

## Folder map

- `src/ghost/app.py` creates the app and mounts routers.
- `src/ghost/config.py` settings from env (`get_settings()`, cached).
- `src/ghost/auth.py` internal token dependency.
- `src/ghost/errors.py` `ApiError` and the `{"error":{"code","message"}}` handlers.
- `src/ghost/routes/` one module per endpoint group.
- `tests/` pytest suite.

## Add a module

1. Create `src/ghost/routes/<name>.py` with a module-level `router = APIRouter()`.
2. Add routes to it and raise `ApiError(status, code, message)` for failures.
3. Nothing else changes: `create_app` mounts it, behind the token. Set `PUBLIC = True` only for unauthenticated routes.
4. Add `tests/test_<name>.py` with a `TestClient` on `create_app()`.

Planned modules (from `docs/contracts/internal.md` and `docs/spec.md`):

- `seal.py`: `POST /commit` (race plan commit, idempotent per id)
- `reveal.py`: `POST /reveal` (race reveal after close, calls settlement for the swap)
- `fortunes.py`: `POST /fortunes`, `POST /fortunes/{id}/reveal`
- `refunds.py`: `POST /refunds`
- `vault.py`: plan and salt storage in `GHOST_DATABASE_URL`
- `hcs.py`: Hedera Consensus Service publishing
- `brain/`: ghost decision logic (momentum baseline, plan building)
- `fortune/`: claim generation for Ghost's Fortune
- `prices.py`: client for `SETTLEMENT_URL /internal/prices`; ghost never calls Uniswap
