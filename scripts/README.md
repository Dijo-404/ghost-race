# @ghost/scripts

One-off operational scripts for the race: account and topic setup, ENS setup and the negative proof, route probes, live evidence, and playtest seeding. Each script is one file in `src/`, run with `tsx`. Nothing registers them: `src/run.ts` finds every `src/<name>.ts` that is not a test, `env.ts` or `run.ts`.

## Run and test

```bash
npm run run -w @ghost/scripts -- <name> [args]   # unknown name lists the scripts
npm run test -w @ghost/scripts
npm run typecheck -w @ghost/scripts
npm run lint -w @ghost/scripts
```

Scripts read the repo-root `.env` (`src/env.ts`; `need()` fails with the variable name, `opt()` takes a fallback). Several scripts move testnet HBAR or sign Sepolia transactions. Read the file header and run with `--dry-run` where it exists before a live run.

## Scripts

| Name | Args | What it does |
| --- | --- | --- |
| `accounts` | `--dry-run`, `--force` | Creates the ghost and operator Hedera accounts with ECDSA keys and prints their IDs for `.env`. Keys are DER, as the ghost service reads them |
| `topics` | `--dry-run`, `--force` | Creates the three HCS topics (`commits`, `rounds`, `ledger`) with their memos and submit keys. Ledger takes a 1-of-2 threshold of ghost and operator keys |
| `ens` | `--dry-run` | Sets up the ENSv2 name on Sepolia: checks the owner address, builds the plan, writes `ghostrace.record` and the topic record through the owner key. `--dry-run` prints the plan only |
| `negative` | none | Sends `setAddr` signed with `ENS_HOT_KEY` on Sepolia. It passes only if the revert is `EACUnauthorizedAccountRoles`, which shows the hot key cannot change the payout address |
| `route` | none | Probes the Uniswap quote API on each configured chain, one request per 200 ms, and prints what each returns. Uses `UNISWAP_API_KEY` |
| `pay` | `check <id> UP\|DOWN`, `pick <id> UP\|DOWN`, `fortune [--horizon speed]` | x402 client against the API. Signs the payer half of the transfer with `PAYER_ACCOUNT_ID` and `PAYER_PRIVATE_KEY`, then prints pass or fail rows for each paywall check. Spends testnet HBAR |
| `seed` | `--accounts N`, `--picks N`, `--fund-hbar N`, `--round ID`, `--allow-large` | Seeds playtest picks. Without `--round` it only uses an open entry window |
| `e2e` | `--rounds N` (default 12), `--min-paid N` (default 3) | Follows consecutive live rounds through the API and runs `verifyRound` on each, then prints a table |
| `live` | none | Reads the topic messages from the Mirror Node and writes `docs/live.md`: round IDs, quote IDs, transaction links. Writes only what the Mirror Node returns |
| `watch` | none (env: `API_URL`, `WATCH_UNTIL`) | Checks the API health (which reports `ghost` and `settlement` up) and how recent the commits topic's last message is. Prints PASS or FAIL rows; writes a GitHub step summary when `GITHUB_STEP_SUMMARY` is set |

## Folder map

- `src/run.ts`: dispatcher. Loads `src/<name>.ts` and calls its default export with the remaining argv. An unknown name prints the list.
- `src/env.ts`: loads the root `.env`; `need(name)` and `opt(name, fallback)`.
- `src/lib/`: shared helpers for `e2e` (`api.ts`, `round.ts`, `table.ts`) and `explorer-links.ts` (HashScan and Sepolia link builders, used by `live`).
- `src/*.test.ts`: unit tests. They inject fetch, clocks and keys, and make no network calls.

## How to add a script

1. Create `src/<name>.ts` with `export default async function (argv: string[]) { ... }`.
2. Use `need()` and `opt()` from `./env.js` for configuration.
3. Add `src/<name>.test.ts` for any non-trivial logic, with injected dependencies.
4. Run it with `npm run run -w @ghost/scripts -- <name>`. Do not edit `package.json` or `run.ts`.
5. If it writes a file or sends a transaction, say so in the table above and in its header.
