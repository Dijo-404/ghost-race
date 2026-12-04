# @ghost/api

Express 5 TypeScript service for the public read routes, the paid pick and fortune routes (x402), and the Mirror Node indexer that fills the Postgres cache. It serves `/api` on `API_PORT` (default 8003).

## Run and test

From `services/api`, or from the repo root with `-w @ghost/api`:

```bash
npm run build       # tsc -p tsconfig.build.json, output in dist/
npm run typecheck
npm run lint
npm test            # vitest run
npm start           # node dist/index.js
npm run rebuild     # tsx src/rebuild.ts: clears the cache and re-syncs from the Mirror Node
```

Config comes from the environment, parsed by `src/config.ts` (zod). The service does not load `.env` itself: Compose injects it through `env_file`, and outside Compose pass it with `node --env-file=../../.env dist/index.js`. Every key has a local default; the API still refuses to start when `DEMO_PAYER_ENABLED=true` without `PAYER_ACCOUNT_ID` (in `TEAM_ACCOUNTS`) and `PAYER_PRIVATE_KEY`. On start it applies `packages/store/schema.sql` with `migrate()` before the indexer runs. Full run order is in [docs/run.md](../../docs/run.md).

## Routes

All routes sit under `/api`. Failures use `{"error":{"code","message","hint"}}`. Codes are listed in [docs/contracts/api.md](../../docs/contracts/api.md).

| Method and path | Module | Notes |
| --- | --- | --- |
| `GET /api/health` | `routes/health.ts` | Checks the Mirror Node |
| `GET /api/rounds/current` | `routes/rounds.ts` | Current round and its state |
| `GET /api/rounds/:id` | `routes/rounds.ts` | One round: commit, quotes, picks summary, result |
| `POST /api/rounds/:id/pick` | `routes/pick.ts` | Entry. x402 paywall (`entry`) |
| `POST /api/fortunes` | `routes/fortunes.ts` | Buys a Ghost's Fortune. x402 paywall (`fortune`) |
| `GET /api/fortunes/:id` | `routes/fortunes.ts` | Sealed or revealed fortune |
| `GET /api/ledger` | `routes/ledger.ts` | Entries, totals (`distinctOutsidePayers`), `teamAccounts` |
| `GET /api/ghost/stats` | `routes/ghost.ts` | Ghost record with `n` |
| `GET /api/prices` | `routes/prices.ts` | Price samples for the chart |
| `POST /api/demo/pick` | `routes/demopay.ts` | Team demo entry. Only when `DEMO_PAYER_ENABLED=true`, otherwise falls through to 404 |

### x402 paywall

`src/paywall.ts` wraps the paid routes. With `X402_ENABLED=true` the route answers `402` with the requirements and settles the retried payment through the facilitator (`src/x402.ts`). With `X402_ENABLED=false` the paid routes accept requests with no payment and record them as `free-` payment IDs. Settlement never publishes those picks to HCS, so they are for playtests only. Protocol and wire details are in [docs/x402.md](../../docs/x402.md).

The demo route's payment hook is not wired in `main` yet: `src/routes/demopay.ts` keeps a `shortcut` comment and throws until `payEntry` is connected.

## Folder map

- `src/index.ts`: entrypoint. Loads config, creates the pool lazily, applies the schema, starts the indexer, listens.
- `src/app.ts`: `createApp(ctx)`. Mounts every router in `src/routes/` at `/api`.
- `src/config.ts`: zod-parsed env and the `Config` type.
- `src/ctx.ts`: shared `Ctx` (config, pool getter, fetch). Read it in routes with `ctxOf(req)`.
- `src/errors.ts`: `ApiError` and the error middleware.
- `src/paywall.ts`, `src/x402.ts`: x402 gate, facilitator calls and the payment header.
- `src/ghostclient.ts`: calls `ghost` (`POST /fortunes`, `POST /refunds`).
- `src/indexer/`: Mirror Node indexer. `index.ts` runs the loop (`start`, `runLoop`, `nextDelay` backoff), `sync.ts` reads messages, `apply.ts` writes them to the cache, `reset.ts` clears the cache for a rebuild.
- `src/rebuild.ts`: the `npm run rebuild` entrypoint.
- `src/routes/`: one file per route group, auto-discovered.

## How to add a module

- Read or x402 route: create `src/routes/<name>.ts` with `export default` an express `Router`. It mounts at `/api` on the next start. No other file changes.
- Expected failure: `throw new ApiError(status, code, message, hint)`. Add the code to `docs/contracts/api.md` first.
- Paid route: pass the router through `paywall('<kind>')` as `routes/pick.ts` and `routes/fortunes.ts` do.
- Indexer change: edit `src/indexer/apply.ts`. Keep it rebuildable: `npm run rebuild` must produce the same cache.
- Test: `<name>.test.ts` next to the module, with supertest on `createApp` and fake fetch and clock.
