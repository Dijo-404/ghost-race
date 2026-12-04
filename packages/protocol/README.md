# @ghost/protocol

Shared commit-reveal protocol: constants, message types, JCS hashing, scoring, stats and verify rules. Runs in Node and in the browser (WebCrypto, no node-only imports in `src`). Source of truth is `docs/contracts/protocol.md`.

## Run

```bash
npm run build      # tsc to dist/
npm run typecheck
npm run lint
npm test           # vitest
```

## Folder map

- `src/constants.ts`: contract constants
- `src/types.ts`: plans, messages (discriminated on `type`), enums, `HcsRef`
- `src/index.ts`: re-exports constants and types only
- `src/hash.ts`, `score.ts`, `stats.ts`, `messages.ts`, `verify.ts`: one module per subpath export (`@ghost/protocol/<name>`)
- `src/smoke.test.ts`: constants, test vectors and stub imports
- `dist/`: build output, what the `exports` map points at

## Add a module

1. Create `src/<name>.ts` (one or two lowercase words).
2. Add an `exports` entry in `package.json` pointing at `dist/<name>.js` and `dist/<name>.d.ts`.
3. Export the public API from that file only; add a test next to it as `src/<name>.test.ts`.
4. Do not re-export it from `index.ts` unless it is types or constants.
