# Run guide

Two ways to run Ghost Race locally:

- **Mock mode**: the web app only, with canned API data. No Postgres, no services, no keys. Use it to click through the screens.
- **Full stack**: Postgres, `ghost`, `settlement`, `api` and `web`, against Hedera testnet and the Uniswap and ENS services. Needs keys in `.env` and funded testnet accounts.

Every variable is listed in [`.env.example`](../.env.example), with no values. Copy it to `.env` in the repo root. Never commit `.env`.

## Prerequisites

- Node 22 or later, npm 10 or later
- Python 3.12 or later and [uv](https://docs.astral.sh/uv/) (ghost service)
- Docker with Compose, or a local Postgres 16 (full stack only)

## Mock mode (web only)

1. Install and build the workspace:

   ```bash
   cp .env.example .env
   npm install
   npm run build
   ```

2. Set these in `apps/web/.env.local` (gitignored). Next.js reads env files only from `apps/web`, so the root `.env` does not reach the web app. The web app reads `NEXT_PUBLIC_*` values only:

   | Variable | Value | Effect |
   | --- | --- | --- |
   | `NEXT_PUBLIC_USE_MOCK` | `true` | Every call in `apps/web/lib/api.ts` returns canned data |
   | `NEXT_PUBLIC_MOCK_ROUND_STATE` | `entry` (default), `sealed`, `racing`, `closed`, `revealed` or `void` | Round state the race home shows |

3. Start the web app. With the flag in `apps/web/.env.local`, run `npm run dev -w @ghost/web`. Or set it on the command line, which needs no file:

   ```bash
   NEXT_PUBLIC_USE_MOCK=true npm run dev -w @ghost/web
   ```

4. Open http://localhost:3000. Screens: `/` race, `/live`, `/reveal/<id>`, `/verify/<id>`, `/fortune`, `/fortune/<id>`, `/ghost`, `/ledger`, `/onboarding`.

Mock mode replaces the API client only. It starts no backend and sends no transaction.

## Full stack

### 1. Fill `.env`

Names only here; the values come from your own accounts. Group by service:

| Service | Variables (see `.env.example`) |
| --- | --- |
| Hedera | `HEDERA_NETWORK`, `MIRROR_NODE_URL`, `GHOST_ACCOUNT_ID`, `GHOST_PRIVATE_KEY`, `OPERATOR_ACCOUNT_ID`, `OPERATOR_PRIVATE_KEY`, `TOPIC_COMMITS`, `TOPIC_ROUNDS`, `TOPIC_LEDGER` |
| Uniswap | `UNISWAP_API_KEY`, `QUOTE_CHAIN_ID`, `SWAP_CHAIN_ID`, `SEPOLIA_RPC_URL`, `GHOST_EVM_KEY` |
| ENS | `ENS_NAME`, `ENS_HOT_KEY`, `ENS_OWNER_KEY`, `GHOST_EVM_ADDRESS` |
| Guardrails | `MAX_SWAP_USD`, `MAX_DAILY_USD`, `GHOST_PAUSED` |
| Team | `TEAM_ACCOUNTS` (excluded from revenue) |
| Round timing | `SEAL_LEAD_SECONDS`, `ENTRY_WINDOW_SECONDS`, `ROUND_SECONDS` |
| Services | `DATABASE_URL`, `GHOST_DATABASE_URL`, `GHOST_URL`, `SETTLEMENT_URL`, `API_URL`, `INTERNAL_TOKEN`, `CORS_ORIGIN` |
| x402 | `X402_ENABLED`, `FACILITATOR_URL`, `PAYER_ACCOUNT_ID`, `PAYER_PRIVATE_KEY`, `ENTRY_FEE_TINYBAR`, `FORTUNE_FEE_TINYBAR`, `DEMO_PAYER_ENABLED` |
| Web (public) | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_MIRROR_URL`, `NEXT_PUBLIC_ENS_NAME`, `NEXT_PUBLIC_SEPOLIA_RPC_URL`, `NEXT_PUBLIC_USE_MOCK` |

Set `INTERNAL_TOKEN` to the same value for every service. The services read their config with empty defaults, so they start without keys; the flows that need a key fail until it is set.

The default ports are `ghost` 8001, `settlement` 8002, `api` 8003 and the web app 3000. Local defaults point the services at each other.

### 2. Start Postgres

Either let Compose start it (step 3a), or run your own Postgres 16 and create the two databases from [`deploy/docker/postgres-init.sql`](../deploy/docker/postgres-init.sql):

```sql
CREATE DATABASE ghost_race;   -- shared cache: api, settlement
CREATE DATABASE ghost_vault;  -- ghost service only: salts and plans until reveal
```

### 3a. Start everything with Compose

```bash
docker compose up --build
```

This starts `postgres`, `ghost` (port 8001), `settlement` (8002) and `api` (8003). Health checks run on `/health` for ghost and settlement and on `/api/health` for api. The web app is not in Compose; run it with step 4.

### 3b. Or start each service by hand

Run these in separate terminals, from the repo root.

```bash
# ghost: plans, salts, commits, reveals, refunds (Python)
cd services/ghost
uv sync
GHOST_DATABASE_URL=postgresql+psycopg://postgres:postgres@localhost:5432/ghost_vault \
  uv run uvicorn ghost.app:create_app --factory --port 8001
```

The TypeScript services do not read `.env` themselves, so pass it with `--env-file`. Without it they start on built-in defaults, and the shared `INTERNAL_TOKEN` check fails between services.

```bash
# settlement: scheduler, Uniswap quotes, swaps, scoring, ENS records (TypeScript)
npm run build -w @ghost/settlement
node --env-file=.env services/settlement/dist/main.js   # SETTLEMENT_PORT, default 8002
```

```bash
# api: x402 routes and read routes; applies the shared schema on start
npm run build -w @ghost/api
node --env-file=.env services/api/dist/index.js         # API_PORT, default 8003
```

`api` runs `migrate()` from `@ghost/store` on start. Start it once before the other TypeScript services read the database.

Set `GHOST_DATABASE_URL` in `.env` (or export it) so the ghost service finds the vault. Its default in `services/ghost/src/ghost/config.py` is a local SQLite file, which is not the Postgres setup above.

### 4. Start the web app

```bash
npm run dev -w @ghost/web             # http://localhost:3000
```

Set `NEXT_PUBLIC_USE_MOCK=false` (or leave it unset) in `apps/web/.env.local` or your shell, so the app calls `NEXT_PUBLIC_API_URL`. The root `.env` does not reach the web app.

### 5. Check it

```bash
curl -s http://localhost:8003/api/health
curl -s http://localhost:8001/health
curl -s http://localhost:8002/health
```

Then open http://localhost:3000. Rounds are `ROUND_SECONDS` long (300 by default) and the ghost seals `SEAL_LEAD_SECONDS` (60) before each opens. A reveal appears only after the round closes and settlement publishes its result.

## Tests and checks

From the repo root:

```bash
npm run lint
npm run typecheck
npm test
cd services/ghost && uv run pytest
```

Per package: see the package README (`services/*/README.md`, `apps/web/README.md`, `scripts/README.md`, `packages/*/README.md`).

## Operator scripts

`npm run run -w @ghost/scripts -- <name>` runs a script from `scripts/src/`. The list and what each does is in [scripts/README.md](../scripts/README.md). Scripts that move money or write ENS records need the keys above; read the script before running it.

## Troubleshooting

- **API exits with a configuration error**: it prints the variables to fix. Keep `DEMO_PAYER_ENABLED=false` unless `PAYER_ACCOUNT_ID` is in `TEAM_ACCOUNTS` and `PAYER_PRIVATE_KEY` is set.
- **ghost cannot connect to the vault**: check `GHOST_DATABASE_URL` and that `ghost_vault` exists.
- **Browser cannot call the API**: check `NEXT_PUBLIC_API_URL` and that `CORS_ORIGIN` is `http://localhost:3000`.
- **No round appears**: rounds come from the settlement jobs; check the `settlement` log for `job started` lines.
