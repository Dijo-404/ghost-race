# @ghost/settlement

Long-running worker for the race: round scheduler, Uniswap quotes, scoring, testnet swaps, ledger and ENS writes. It also serves an internal HTTP API on `SETTLEMENT_PORT` (default 8002). This folder is the skeleton: the server, config, and module discovery. No jobs or routes yet.

## Run and test

Run from `services/settlement`:

```bash
npm run build       # compile to dist/
npm run typecheck
npm run lint
npm test
npm start           # node dist/main.js, serves GET /health
```

## Folder map

- `src/main.ts`: boots config, context, server, jobs and routes; stops jobs on SIGINT/SIGTERM
- `src/config.ts`: zod-parsed env with local-dev defaults
- `src/ctx.ts`: `Context` and `Job` types, `createContext`
- `src/log.ts`: JSON-line logger
- `src/server.ts`: Express app, `GET /health`, `/internal` behind the token
- `src/auth.ts`: `x-internal-token` check
- `src/loader.ts`: folder auto-discovery
- `src/jobs/`: background jobs, one file each (created with the first job)
- `src/internal/`: internal routers, one file each (created with the first router)

## How to add a module

- Job: add `src/jobs/<name>.ts` with `export default { name, start(ctx) }`. `start` returns a stop function or nothing.
- Internal endpoint: add `src/internal/<name>.ts` with `export default router` (an `express.Router`). It is served under `/internal` and needs the token.
- Shared helper: add its own file in `src/` and import it. Helpers are not discovered.
- Tests: `<name>.test.ts` next to the module. The loader ignores them.

Planned modules, from `docs/contracts/internal.md` (not written yet):

- `uniswap.ts`: Uniswap API client and rate limit (helper)
- `sampler`: 15-second price samples (job)
- `scheduler`: round loop, commit at T-60 s, reveal after close (job)
- `scoring`: move, Brier and record scoring (helper)
- `swap`: `POST /internal/swap` executor (internal route)
- `guardrails`: allowlist, caps, slippage, kill switch (helper)
- `ens`: ENS record writes (helper)
- `ledger`: revenue, cost and veto entries (helper)
- `picks`: pick hand-off from Postgres to HCS (job)
- `fortune`: fortune sealing and reveal (job)
