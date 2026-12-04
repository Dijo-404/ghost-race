# @ghost/protocol

Shared commit-reveal protocol: constants, message types, JCS hashing, scoring, stats, the Mirror Node reader and the verify rules. Runs in Node and in the browser (WebCrypto; no node-only imports in `src`). The source of truth is [docs/contracts/protocol.md](../../docs/contracts/protocol.md), and [docs/test-vectors.json](../../docs/test-vectors.json) is the shared hash suite.

## Run and test

```bash
npm run build       # tsc -p tsconfig.build.json, output in dist/
npm run typecheck
npm run lint
npm test            # vitest run
```

Other workspaces import `dist/`, so run `npm run build -w @ghost/protocol` after changing `src`. The root `npm test` and `npm run typecheck` already do this first.

## Folder map

- `src/constants.ts`: contract constants (round and entry timing, flat band, slippage cap, HCS message size, pair).
- `src/types.ts`: plans, messages (discriminated on `type`), enums, `HcsRef`.
- `src/index.ts`: re-exports constants and types only.
- `src/hash.ts`: `canonicalize` (JCS of a plan), `generateSalt`, `commitmentOf` (WebCrypto SHA-256).
- `src/messages.ts`: message builders and parsers for the topics.
- `src/score.ts`: move in basis points, flat band, outcome and side correctness, Brier score, claim evaluation for fortunes.
- `src/stats.ts`: `computeRecord`, calibration bins, fortune record.
- `src/mirror.ts`: the only Mirror Node reader (`fetchTopicMessages`, `buildVerifyInput`, `MirrorError`).
- `src/verify.ts`: `verifyRound` and its six rules. Each rule returns `ok` with a reason, or fails with evidence.
- `fixtures/`: round fixtures for verify tests, one per rule, with the expected result in `manifest.json`. `build.mjs` generates them from `docs/test-vectors.json`.
- `dist/`: build output. The `exports` map points at it.

## Subpath exports

`@ghost/protocol` (constants and types), `@ghost/protocol/constants`, `/types`, `/messages`, `/hash`, `/score`, `/stats`, `/verify`, `/mirror`, and `/fixtures/*`.

## Verify rules

`verifyRound` checks, in order: `single_commit`, `commit_before_open`, `commitment_matches`, `reveal_after_close`, `quotes_match_result`, `swap_matches_plan`. Rule 6 reports `swap_skipped` when no swap transaction exists; that is a pass with a reason, not a failure.

## Add a module

1. Create `src/<name>.ts` (one or two lowercase words).
2. Add an `exports` entry in `package.json` pointing at `dist/<name>.js` and `dist/<name>.d.ts`.
3. Export the public API from that file only, and add `src/<name>.test.ts` beside it.
4. Do not re-export it from `index.ts` unless it holds types or constants.
5. A change to a rule or hash needs a contract change first, and a new fixture with its expected rule in `manifest.json`.
