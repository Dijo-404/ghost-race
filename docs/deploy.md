# Deployment

**Host choice: Render** for `ghost`, `settlement` and `api`, managed Postgres on Render, and the frontend on Vercel.
Reason: one Blueprint file (`deploy/platform/render/render.yaml`) holds the service, port, health path, instance count and the non-secret values, and it reads the same Dockerfiles as local Compose (`deploy/docker/`). Railway was the alternative; its config-as-code file cannot hold environment values, so `X402_ENABLED=true` could not live in the api definition.

## Current deployment: Render free plan plus Vercel

What runs today (2026-12-05), created through the Render REST API with the Render CLI login and the Vercel CLI:

- **One free Render web service** named `ghost-race` (`https://ghost-race.onrender.com`) builds `deploy/docker/all.Dockerfile`. `deploy/docker/all-start.sh` runs the api on the public port and settlement and ghost on loopback only, so the two services that move funds are not reachable from outside. It exits if any of the three dies, and Render restarts it. Blueprint: `deploy/platform/render/render.free.yaml` (valid with `render blueprints validate`).
- **A free Render Postgres** `ghost-race-db`. Free Postgres expires 30 days after creation (2027-01-04 for this one); its internal connection string is the service's `DATABASE_URL`, and ghost derives its vault URL from it. Ghost and settlement share one database; their table names do not collide.
- **The web app on Vercel**: project `ghost-race`, root directory `apps/web`, production URL `https://ghost-race-psi.vercel.app`, with `NEXT_PUBLIC_API_URL` set to the Render URL.
- **Sleep.** A free web service sleeps without inbound traffic, and a sleeping ghost misses its commit window. `all-start.sh` sends a request to its own public address every 4 minutes, and `.github/workflows/uptime.yml` also checks the api every 5 minutes.
- **Env changes need a deploy, not a restart.** Updating an env var through the API (`PUT /v1/services/{id}/env-vars/{key}`) only takes effect after `POST /v1/services/{id}/deploys`; `POST .../restart` keeps the old value.
- **Never run two ghosts.** Stop any local Compose stack before the hosted one commits, or both publish a commit for the same round and the round is void.
- The three-service Blueprint `render.yaml` needs paid plans (private services have no free plan) and stays as the upgrade path.

Rules that apply to every host:

- Each service runs as exactly one instance. Settlement holds an advisory lock, and a second instance would double-run rounds and swaps.
- Secret values live only in the Render and Vercel dashboards. Nothing secret goes in the repo.
- Keep services up until judging ends on 10 Dec. Spec: "Repo, environment and deployment".

## Services

| Service | Dockerfile | Health path | Port | Instances |
| --- | --- | --- | --- | --- |
| ghost | `deploy/docker/ghost.Dockerfile` | `/health` (private; probed by api `/api/health`) | 8001 | 1 |
| settlement | `deploy/docker/settlement.Dockerfile` | `/health` (private; probed by api `/api/health`) | 8002 | 1, no autoscaling |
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
| `API_URL` | - | - | - | - | optional | operator shell for scripts (default `http://localhost:8003`; `e2e` requires it); GitHub repository variable for `uptime.yml`; api public URL |
| `CORS_ORIGIN` | - | - | required | - | - | api host: the Vercel URL |
| `DATABASE_URL` | - | required | required | - | - | Blueprint `fromDatabase` (`ghost_race`) |
| `DEMO_PAYER_ENABLED` | - | - | optional | - | - | api host; `false` in production |
| `ENS_HOT_KEY` | - | required | - | - | required | settlement host secret; operator shell for ENS and negative setup |
| `ENS_NAME` | required | required | required | - | required | ghost, settlement, api hosts; operator shell for the negative demo (required) and live report (optional) |
| `ENS_OWNER_KEY` | - | empty | - | - | required | never on a host; setup only, kept offline; operator shell for ENS setup |
| `ENS_PARENT` | - | - | - | - | required | operator shell for ENS setup only; ENS parent name |
| `ENS_SCOPE_MECHANISM` | - | - | - | - | required | operator shell for ENS setup only; `per-key` or `per-type` |
| `ENS_SIMULATE` | - | - | - | - | optional | operator shell only, with `--dry-run`; `1` simulates the owner writes for an ENS setup dry run; never set on a host |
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
| `GHOST_URL` | optional | required | required | - | required | each host's own internal URL; api host probes `/health` on it |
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
| `NEXT_PUBLIC_ROUND_ATTESTATION_PUBLIC_KEY` | - | - | - | optional | - | Vercel: pinned ML-DSA-65 public key |
| `NEXT_PUBLIC_SEPOLIA_RPC_URL` | - | - | - | optional | - | Vercel; browser-visible, use a public RPC without a secret key |
| `NEXT_PUBLIC_USE_MOCK` | - | - | - | optional | - | Vercel; `false` in production |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | - | - | - | optional | - | Vercel |
| `GHOST_ROUND_ATTESTATION_SEED` | - | - | - | optional | - | Vercel: sensitive, server-only ML-DSA-65 seed |
| `OPERATOR_ACCOUNT_ID` | - | required | - | - | required | settlement host |
| `OPERATOR_PRIVATE_KEY` | - | required | - | - | required | settlement host secret |
| `PAYER_ACCOUNT_ID` | - | - | optional | - | optional | api host only for demo payer; empty otherwise |
| `PAYER_PRIVATE_KEY` | - | - | optional | - | optional | api host secret only for demo payer; empty otherwise |
| `QUOTE_CHAIN_ID` | - | optional | - | - | optional | settlement host |
| `ROUND_SECONDS` | optional | optional | - | - | optional | ghost, settlement hosts |
| `SEAL_LEAD_SECONDS` | optional | optional | - | - | - | ghost, settlement hosts |
| `SEPOLIA_RPC_URL` | - | required | - | - | required | settlement host secret; operator shell for ENS and negative setup |
| `SETTLEMENT_PORT` | - | optional | - | - | - | settlement host (`PORT` in Blueprint) |
| `SETTLEMENT_URL` | required | - | required | - | required | ghost and api hosts; api host probes `/health` on it |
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
4. Confirm ghost and settlement are `pserv` services with no public URL, and one instance each. Confirm `/api/health` shows `ghost` and `settlement` as `true`.

**Private services and health (#60, #61).** ghost and settlement are private `pserv` services in the Blueprint: no public URL and no Render health check, because Render health checks apply only to web services. They move funds (refunds, swaps) and are guarded only by one shared static `x-internal-token`, so they must not be reachable from the internet. Only the api is public. The api reaches them over Render's private network through `GHOST_URL` and `SETTLEMENT_URL` (private hostnames, for example `http://<ghost-private-host>:8001`), and its `GET /api/health` probes each one's `/health` with a 2.5 s timeout. `.github/workflows/uptime.yml` runs `watch`, which calls only the public api health and fails when `ghost` or `settlement` is `false`. The api answers 200 with `ok: false` when a peer is down, so the uptime check fails loudly. Render's api health check passes whenever the api process answers, so a ghost or settlement outage never blocks an api deploy. Only `uptime.yml` catches those outages, through the `ok`, `ghost` and `settlement` flags.

## Vercel setup

Human step.

1. Import the repo as a project. Set the Root Directory to `apps/web`. Turn on "Include source files outside the Root Directory" so the install can reach the workspace root.
2. `apps/web/vercel.json` sets the framework to Next.js, installs from the repo root, and builds `@ghost/protocol` before `@ghost/web`.
3. Set the `NEXT_PUBLIC_*` names from the matrix. Set `CORS_ORIGIN` on api to the Vercel URL. The optional round-attestation signer also needs one server-only environment variable.

### Post-quantum round attestations

On demand, the Vercel route checks a scored race's seal, reveal, quotes and result against Hedera Mirror Node. It signs those records with ML-DSA-65 once those checks pass. The browser builds the same payload from its own Mirror Node read and checks the signature with the deployment's public key. The proof covers the records read at attestation time, including historical races. Hedera and Sepolia keep their protocol and wallet signatures. [NIST FIPS 204](https://csrc.nist.gov/pubs/fips/204/final)

Generate an ML-DSA-65 key pair from a fresh cryptographically random 32-byte seed using `@noble/post-quantum/ml-dsa.js`. Store the lowercase hex seed as sensitive `GHOST_ROUND_ATTESTATION_SEED` in Vercel. Set the matching lowercase hex public key as `NEXT_PUBLIC_ROUND_ATTESTATION_PUBLIC_KEY` and redeploy so Next.js pins it in the browser build. Leave the values empty to disable the feature. If rotating the key, change both values together and redeploy. Archive the previous public key separately to verify old downloads.

On a scored round's Verify page, select **Check signature**, toggle **Tamper test** on and off, and confirm the result changes from verified to mismatch and back. **Open signed evidence** exposes the UTF-8 payload, hex signature and public key. For independent verification, check ML-DSA-65 over the exact UTF-8 bytes of `payload` using the public key pinned by the deployment at issuance.

## Runbook

Order matters: each service needs the ones before it.

1. Postgres: instance up, `ghost_race` and `ghost_vault` both exist.
2. ghost: deploy, then smoke check through the api once the api is up.
3. settlement: deploy, then smoke check through the api once the api is up.
4. api: deploy with `X402_ENABLED=true`, then smoke check.
5. web: deploy on Vercel, then open the app and load a round.

Smoke check, from anywhere. ghost and settlement have no public URL, so check them through the api:

```bash
curl -fsS https://<api-host>/api/health
```

It must return 200. The body should show `"ok":true`, `"ghost":true` and `"settlement":true`. Render uses the `/api/health` check to gate the api deploy, and uptime.yml repeats this check every 5 minutes.

Pausing: set `GHOST_PAUSED` to `true` on ghost and settlement in the dashboards and restart both. The ghost stops new commits and swaps, and rounds still settle on quotes. Set it back to `false` to resume.

## Spec and contract references

- `docs/spec.md` "Repo, environment and deployment": host choice, one instance per service, environment variable list, 24 hours of live rounds before submission.
- `docs/spec.md` "Security and guardrails": key handling, guardrails, kill switch, threats table.
- `docs/contracts/internal.md` "Ownership": settlement is the single writer for its jobs; the ghost vault has its own database.
- `docs/contracts/api.md` "GET /api/health": api health route, including the ghost and settlement flags.
- `deploy/docker/*.Dockerfile` (#59): images and start commands.
