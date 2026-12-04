# Deployment

**Host choice: Render** for `ghost`, `settlement` and `api`, managed Postgres on Render, and the frontend on Vercel.
Reason: one Blueprint file (`deploy/platform/render/render.yaml`) holds the service, port, health path, instance count and the non-secret values, and it reads the same Dockerfiles as local Compose (`deploy/docker/`). Railway was the alternative; its config-as-code file cannot hold environment values, so `X402_ENABLED=true` could not live in the api definition.

Rules that apply to every host:

- Each service runs as exactly one instance. Settlement holds an advisory lock, and a second instance would double-run rounds and swaps.
- Secret values live only in the Render and Vercel dashboards. Nothing secret goes in the repo.
- Keep services up until judging ends on 10 Dec. Spec: "Repo, environment and deployment".

## Services

| Service | Dockerfile | Health path | Port | Instances |
| --- | --- | --- | --- | --- |
| ghost (private) | `deploy/docker/ghost.Dockerfile` | `/health`, checked from the api shell | 8001 | 1 |
| settlement (private) | `deploy/docker/settlement.Dockerfile` | `/health`, checked from the api shell | 8002 | 1, no autoscaling |
| api | `deploy/docker/api.Dockerfile` | `/api/health` | 8003 | 1 |
| web | Vercel, Next.js | `/` | n/a | Vercel managed |

Start commands are the `CMD` in each Dockerfile. The Blueprint does not override them.

Render sends traffic to the `PORT` value, so the Blueprint sets `PORT` to the port each service already listens on.

## Environment matrix

Cell values: `required` (no usable default, set it), `optional` (code default, set it to override), `empty` (read by code but left blank on hosts), `-` (not read by that service). Names only, no values. Values for secrets go in the host dashboard. Source for each name: `services/ghost/src/ghost/config.py`, `services/settlement/src/config.ts`, `services/api/src/config.ts`, `apps/web/lib/env.ts`, and the `scripts/src` files that read them.

| Variable | ghost | settlement | api | web | scripts | where set |
| --- | --- | --- | --- | --- | --- | --- |
| `API_PORT` | - | - | optional | - | - | api host (`PORT` in Blueprint) |
| `API_PUBLIC_URL` | - | - | - | - | required | operator shell for ENS setup; public https URL of api, no `/api` suffix |
| `API_URL` | - | - | - | - | required | operator shell for scripts; GitHub repository variable for `uptime.yml`; api public URL |
| `CORS_ORIGIN` | - | - | required | - | - | api host: the Vercel URL |
| `DATABASE_URL` | - | required | required | - | - | Blueprint `fromDatabase` (`ghost_race`) |
| `DEMO_PAYER_ENABLED` | - | - | optional | - | - | api host; `false` in production |
| `ENS_HOT_KEY` | - | required | - | - | - | settlement host secret |
| `ENS_NAME` | required | required | required | - | - | ghost, settlement, api hosts |
| `ENS_OWNER_KEY` | - | empty | - | - | - | never on a host; setup only, kept offline |
| `ENS_PARENT` | - | - | - | - | required | operator shell for ENS setup only; ENS parent name |
| `ENS_SCOPE_MECHANISM` | - | - | - | - | required | operator shell for ENS setup only; `per-key` or `per-type` |
| `ENTRY_FEE_TINYBAR` | optional | optional | optional | - | optional | ghost, settlement, api hosts |
| `ENTRY_WINDOW_SECONDS` | optional | optional | optional | - | - | ghost, settlement, api hosts |
| `FACILITATOR_URL` | - | - | required | - | - | api host |
| `FORTUNE_FEE_TINYBAR` | optional | optional | optional | - | optional | ghost, settlement, api hosts |
| `FORTUNE_HORIZON_SECONDS` | optional | - | - | - | - | ghost host |
| `FORTUNE_LLM` | optional | - | - | - | - | ghost host |
| `GHOST_ACCOUNT_ID` | required | required | required | - | required | ghost, settlement, api hosts |
| `GHOST_DATABASE_URL` | required | - | - | - | - | ghost host secret (`ghost_vault` database) |
| `GHOST_EVM_ADDRESS` | - | - | - | - | required | operator shell for ENS setup; public address, not a key |
| `GHOST_EVM_KEY` | - | required | - | - | required | settlement host secret |
| `GHOST_PAUSED` | optional | optional | - | - | - | ghost and settlement hosts; kill switch |
| `GHOST_PRIVATE_KEY` | required | - | - | - | required | ghost host secret |
| `GHOST_TEST_DATABASE_URL` | - | - | - | - | - | local test runs only |
| `GHOST_URL` | optional | required | required | - | required | each host's own internal URL; GitHub repository variable for `uptime.yml` (public URL, see open decision) |
| `HEDERA_NETWORK` | optional | optional | optional | - | optional | Blueprint (`testnet`) |
| `INTERNAL_TOKEN` | required | required | required | - | - | ghost, settlement, api hosts; same value on all three |
| `MAX_DAILY_USD` | optional | optional | - | - | - | ghost and settlement hosts |
| `MAX_SWAP_USD` | optional | optional | - | - | - | ghost and settlement hosts |
| `MIRROR_NODE_URL` | optional | optional | optional | - | required | ghost, settlement, api hosts; GitHub repository variable for `uptime.yml` |
| `NEGATIVE_TX_HASH` | - | - | - | - | optional | operator shell for the negative-test demo; Sepolia tx hash of the failed `setAddr` |
| `NEXT_PUBLIC_API_URL` | - | - | - | required | - | Vercel: the api public URL |
| `NEXT_PUBLIC_DEV_PLAYER_ACCOUNT` | - | - | - | optional | - | Vercel; leave empty in production |
| `NEXT_PUBLIC_ENS_NAME` | - | - | - | optional | - | Vercel |
| `NEXT_PUBLIC_MIRROR_URL` | - | - | - | optional | - | Vercel |
| `NEXT_PUBLIC_MOCK_ROUND_STATE` | - | - | - | optional | - | Vercel; mock only |
| `NEXT_PUBLIC_PAYER_MODE` | - | - | - | optional | - | Vercel |
| `NEXT_PUBLIC_SEPOLIA_RPC_URL` | - | - | - | optional | - | Vercel; browser-visible, use a public RPC without a secret key |
| `NEXT_PUBLIC_USE_MOCK` | - | - | - | optional | - | Vercel; `false` in production |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | - | - | - | optional | - | Vercel |
| `OPERATOR_ACCOUNT_ID` | - | required | - | - | required | settlement host |
| `OPERATOR_PRIVATE_KEY` | - | required | - | - | required | settlement host secret |
| `PAYER_ACCOUNT_ID` | - | - | optional | - | optional | api host only for demo payer; empty otherwise |
| `PAYER_PRIVATE_KEY` | - | - | optional | - | optional | api host secret only for demo payer; empty otherwise |
| `QUOTE_CHAIN_ID` | - | optional | - | - | optional | settlement host |
| `ROUND_SECONDS` | optional | optional | - | - | optional | ghost, settlement hosts |
| `SEAL_LEAD_SECONDS` | optional | optional | - | - | - | ghost, settlement hosts |
| `SEPOLIA_RPC_URL` | - | required | - | - | - | settlement host secret |
| `SETTLEMENT_PORT` | - | optional | - | - | - | settlement host (`PORT` in Blueprint) |
| `SETTLEMENT_URL` | required | - | required | - | required | ghost and api hosts; GitHub repository variable for `uptime.yml` (public URL, see open decision) |
| `SWAP_CHAIN_ID` | - | optional | - | - | optional | settlement host |
| `TEAM_ACCOUNTS` | required | required | required | - | optional | ghost, settlement, api hosts; team wallets excluded from revenue |
| `TOPIC_COMMITS` | required | required | required | - | required | ghost, settlement, api hosts; GitHub repository variable for `uptime.yml` |
| `TOPIC_LEDGER` | required | required | required | - | required | ghost, settlement, api hosts |
| `TOPIC_ROUNDS` | required | required | required | - | required | ghost, settlement, api hosts |
| `UNISWAP_API_KEY` | - | required | - | - | optional | settlement host secret |
| `WATCH_UNTIL` | - | - | - | - | optional | operator shell or GitHub repository variable; end date of the watch job, default `2026-12-10` |
| `X402_ENABLED` | - | - | required | - | - | api host; **required in production, set to `true`**. Unset means paid routes accept requests with no payment check. |

Notes:

- `X402_ENABLED` is required on api in production and must be set to `true` explicitly. The api fail-closed check that refuses to start without it is owned by #31; this issue only sets the variable. The Blueprint sets it to `true` on api.
- `NEXT_PUBLIC_*` values are compiled into the browser bundle. Only those names may be set on Vercel. Every other name stays on a host.
- `ENS_OWNER_KEY` stays empty on every host. Use it only for the one-time ENS setup and the negative-test demo, then keep it offline.

## Postgres

One managed Postgres instance, two databases:

- `ghost_race`: `DATABASE_URL` on settlement and api. The Blueprint creates it and fills the value.
- `ghost_vault`: `GHOST_DATABASE_URL` on ghost only. Create it by hand on the same instance: `CREATE DATABASE ghost_vault;` (the local Compose init does the same in `deploy/docker/postgres-init.sql`). Its connection string goes in the ghost host secret.
- The Blueprint sets `ipAllowList: []`, which blocks all external connections. Only services in the same Render region reach the database, over the internal URL. For the one-time `CREATE DATABASE` step, add your own IP to the instance's allow list in the Render dashboard, run the command with the external URL, then remove the entry. Do not leave the entry in place.

## Render setup

Human step. The Blueprint is not validated by this repo, so check it on first deploy.

1. In Render, create a Blueprint from this repo and set the Blueprint file path to `deploy/platform/render/render.yaml`.
2. Enter every `sync: false` value in the dashboard. Use the matrix above to choose the value for each name.
3. Create the `ghost_vault` database (see Postgres) and set `GHOST_DATABASE_URL` on ghost.
4. Confirm ghost and settlement are private services (no public URL) and all three show one instance.

**Open decision (blocks #61).** ghost and settlement are private (`pserv`), so they have no public URL and no Render health check. `.github/workflows/uptime.yml` (#61) runs on GitHub Actions and requests `${GHOST_URL}/health` and `${SETTLEMENT_URL}/health` from outside Render, so those requests cannot reach private services and the watch job fails every 5 minutes until this is resolved. Options:

1. Make ghost and settlement `web` services with `healthCheckPath: /health`. Their other routes already require `x-internal-token`.
2. Keep them private and change #61 so a public route (for example on api) reports their health.

Not decided. The team owner picks one; the choice must then be written here and on #60 and #61. Spec "Deployment" says "with health checks", which option 2 does not satisfy on the Render side.

## Vercel setup

Human step.

1. Import the repo as a project. Set the Root Directory to `apps/web`. Turn on "Include source files outside the Root Directory" so the install can reach the workspace root.
2. `apps/web/vercel.json` sets the framework to Next.js, installs from the repo root, and builds `@ghost/protocol` before `@ghost/web`.
3. Set only the `NEXT_PUBLIC_*` names from the matrix. Set `CORS_ORIGIN` on api to the Vercel URL.

## Runbook

Order matters: each service needs the ones before it.

1. Postgres: instance up, `ghost_race` and `ghost_vault` both exist.
2. ghost: deploy, then smoke check.
3. settlement: deploy, then smoke check.
4. api: deploy with `X402_ENABLED=true`, then smoke check.
5. web: deploy on Vercel, then open the app and load a round.

Smoke checks. ghost and settlement are private, so they have no public URL and cannot be curled from outside. Run their checks from a Render shell on api, using the private hostnames (confirm each name in the Render dashboard on first deploy):

```bash
# in the api shell
curl -fsS http://ghost:8001/health
curl -fsS http://settlement:8002/health
# from anywhere
curl -fsS https://<api-host>/api/health
```

Each must return 200. The api body should show `"ok":true`. Private services have no Render health check (`healthCheckPath` is web-only), so a failed deploy is caught by these checks, not by Render.

Pausing: set `GHOST_PAUSED` to `true` on ghost and settlement in the dashboards and restart both. The ghost stops new commits and swaps, and rounds still settle on quotes. Set it back to `false` to resume.

## Spec and contract references

- `docs/spec.md` "Repo, environment and deployment": host choice, one instance per service, environment variable list, 24 hours of live rounds before submission.
- `docs/spec.md` "Security and guardrails": key handling, guardrails, kill switch, threats table.
- `docs/contracts/internal.md` "Ownership": settlement is the single writer for its jobs; the ghost vault has its own database.
- `docs/contracts/api.md` "GET /api/health": api health route.
- `deploy/docker/*.Dockerfile` (#59): images and start commands.
