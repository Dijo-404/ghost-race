# @ghost/scripts

One-off operational scripts for the ghost race, run with `tsx`. Each script is a file in `src/`; nothing is registered anywhere.

## Run and test

```bash
npm run run -w @ghost/scripts -- <name> [args]   # unknown name lists the scripts
npm run test -w @ghost/scripts
npm run typecheck -w @ghost/scripts
npm run lint -w @ghost/scripts
```

Scripts read the repo-root `.env` when it exists. Copy `.env.example` and fill in the values you need.

## Folder map

- `src/run.ts`: dispatcher. Loads `src/<name>.ts` and calls its default export with the remaining argv.
- `src/env.ts`: loads the root `.env`; `need(name)` and `opt(name, fallback)`.
- `src/*.test.ts`: tests for the shared code.

## Planned scripts

From `docs/spec.md`. None exist yet.

- `topics`: create the HCS topics and their submit keys.
- `accounts`: set up the ghost and operator Hedera accounts.
- `ens`: set up the ENSv2 name and its records.
- `negative`: the recorded failed `setAddr` demo.
- `seed`: seed playtest data.
- `pay`: check the x402 paywall (402 when unpaid, one log per payment, replay rejected).
- `live`: run consecutive live testnet rounds.

## How to add a script

1. Create `src/<name>.ts` with `export default async function (argv: string[]) { ... }`.
2. Use `need()` and `opt()` from `./env.js` for configuration.
3. Add `src/<name>.test.ts` for any non-trivial logic.
4. Run it with `npm run run -w @ghost/scripts -- <name>`. Do not edit `package.json` or `run.ts`.
