# @ghost/settlement

Long-running TypeScript worker. It runs the round scheduler, samples prices, quotes Uniswap, executes the testnet swap of a revealed plan, scores rounds, publishes picks and results to HCS, and writes the ENS record. It also serves an internal HTTP API on `SETTLEMENT_PORT` (default 8002).

## Run and test

From `services/settlement`, or from the repo root with `-w @ghost/settlement`:

```bash
npm run build       # tsc -p tsconfig.build.json, output in dist/
npm run typecheck
npm run lint
npm test            # vitest run
npm start           # node dist/main.js
```

`GET http://localhost:8002/health` answers once the server is up. Config comes from the environment, parsed by `src/config.ts` (zod). The service does not load `.env` itself: Compose injects it through `env_file`, and outside Compose pass it with `node --env-file=../../.env dist/main.js`. Every key has an empty or local default, so the process starts without keys, but the jobs that need a key do nothing useful until it is set. Full local run order is in [docs/run.md](../../docs/run.md).

## Routes

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `GET /health` | none | Liveness |
| `GET /internal/prices` | `x-internal-token` | Latest price samples, read by `ghost` |
| `POST /internal/swap` | `x-internal-token` | Runs the guarded testnet swap for a revealed plan (`roundId`, `dir`, `sizeUsd`, `maxSlipBps`), called by `ghost` at reveal |

Internal routes are mounted under `/internal` (`src/server.ts`). Request bodies are capped at 16 kB.

## Jobs

Each file in `src/jobs/` is one background job and starts at boot in file order.

| Job | Role |
| --- | --- |
| `rounds` | Round scheduler: commit at T−`SEAL_LEAD_SECONDS`, open and close quotes, reveal after close |
| `sampler` | 15-second price samples |
| `picks` | Publishes each settled entry as a `pick` message and its revenue entry, or marks it late |
| `duplicates` | Voids a race round whose ghost sealed more than one commit |
| `results` | Scores each round from its two quotes and publishes `result` and `settle` |
| `records` | Writes the `ghostrace.record` text record on `ENS_NAME` with the hot key |
| `fortunes` | Seals and reveals Ghost's Fortune claims |
| `hcsfees` | Reads the ledger topic's cost entries from the Mirror Node into the cache |

## Helpers in `src/`

| File | What it is |
| --- | --- |
| `uniswap.ts` | Uniswap Trading API client: `/quote`, `/check_approval`, `/swap`. Rate limit 6 requests per second, 2 s timeout, 4 attempts. Maps HTTP 401 and 403 to `ACCESS_DENIED` |
| `guardrails.ts` | `checkSwap`: kill switch (`GHOST_PAUSED`), per-swap cap `MAX_SWAP_USD`, daily cap `MAX_DAILY_USD`, slippage bound. Returns a veto reason |
| `swap.ts` | Sepolia swap executor: only `approve` calls to Permit2 or the router with a capped amount, router call, 40 s deadline |
| `scoring.ts` | Round scoring from the two quotes (move, flat call, Brier), using `@ghost/protocol/score` |
| `ens.ts` | Builds and checks the `ghostrace.record` value (`assertRecordValue`) and writes it (`writeRecord`) |
| `hcs.ts`, `payments.ts`, `ledger.ts` | HCS publishing, payment checks against the Mirror Node, ledger entries (entry and fortune revenue, gas, veto) |
| `ghostclient.ts` | Calls `ghost` (`/commit`, `/reveal`, `/refunds`) with the internal token |
| `bucket.ts` | Rate-limit bucket shared by the Uniswap client |
| `ctx.ts`, `log.ts`, `auth.ts` | Context and types, JSON-line logger, token check |

## Config (names only)

`HEDERA_NETWORK`, `MIRROR_NODE_URL`, `GHOST_ACCOUNT_ID`, `OPERATOR_ACCOUNT_ID`, `OPERATOR_PRIVATE_KEY`, `TOPIC_COMMITS`, `TOPIC_ROUNDS`, `TOPIC_LEDGER`, `UNISWAP_API_KEY`, `QUOTE_CHAIN_ID`, `SWAP_CHAIN_ID`, `SEPOLIA_RPC_URL`, `GHOST_EVM_KEY`, `ENS_NAME`, `ENS_HOT_KEY`, `ENS_OWNER_KEY`, `ENTRY_FEE_TINYBAR`, `FORTUNE_FEE_TINYBAR`, `MAX_SWAP_USD`, `MAX_DAILY_USD`, `GHOST_PAUSED`, `TEAM_ACCOUNTS`, `SEAL_LEAD_SECONDS`, `ENTRY_WINDOW_SECONDS`, `ROUND_SECONDS`, `DATABASE_URL`, `GHOST_URL`, `INTERNAL_TOKEN`, `SETTLEMENT_PORT`.

## Add a module

- Job: `src/jobs/<name>.ts` with `export default { name, start(ctx) }`. `start` may return a stop function. The loader takes every `.ts` or `.js` file in the folder except `*.test.ts` and `*.d.ts`.
- Internal route: `src/internal/<name>.ts` with `export default` an `express.Router`. It is mounted under `/internal` and needs the token.
- Helper: a file in `src/` imported by name. Helpers are not discovered.
- Tests: `<name>.test.ts` next to the module. Tests use injected clocks, fetch and keys; no network.
