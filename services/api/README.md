# @ghost/api

Express 5 service for the public read routes and x402-gated routes (`/api`). Port from `API_PORT` (default 8003).

## Run and test

```bash
npm run build      # tsc to dist/
npm run typecheck
npm run lint
npm test           # vitest
npm start          # node dist/index.js
```

Run from `services/api` or from the repo root with `npm run <script> -w services/api`. Config comes from the repo-root `.env`; every variable has a local-dev default.

## Folder map

- `src/index.ts`: entrypoint. Loads config, creates the pool lazily, listens.
- `src/app.ts`: `createApp(ctx)`. Mounts every router in `src/routes/` at `/api`.
- `src/config.ts`: zod-parsed env and the `Config` type.
- `src/ctx.ts`: shared `Ctx` (config, pool getter, fetch). Read it in routes with `ctxOf(req)`.
- `src/errors.ts`: `ApiError` and the error middleware (`{"error":{"code","message","hint"}}`).
- `src/routes/`: one file per route group. Auto-discovered.
- `src/indexer/`: Mirror Node indexer (not yet written). Export `start(ctx)`.

## How to add a module

- Read route or x402 route: create `src/routes/<name>.ts`, `export default` an express `Router`. It mounts at `/api` on the next start. No other file changes.
- Throw `new ApiError(status, code, message, hint)` for expected failures. Codes are listed in `docs/contracts/api.md`.
- Indexer: create `src/indexer/<name>.ts` exporting `start(ctx: Ctx)`, and start it from `src/index.ts`.
- Add a supertest case in `src/app.test.ts` or next to the new file as `<name>.test.ts`.
