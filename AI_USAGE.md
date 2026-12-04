# AI usage

Required by the hackathon rules. Lists every file written or assisted by AI, and the spec and prompt files used to drive the AI.

## Tools

- Claude Code (Claude models) for scaffolding, planning and implementation.

## Driving documents

| File | Role |
| --- | --- |
| `docs/spec.md` | Technical design the work is built from |
| `docs/contracts/` | Contracts derived from the spec |
| `AGENTS.md` | Instructions given to agents |

## Files written or assisted by AI

Add a row in the PR that creates or substantially edits a file.

| Path | Assistance |
| --- | --- |
| `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `AGENTS.md`, `AI_USAGE.md`, `FEEDBACK.md` | Drafted by AI |
| `docs/contracts/*`, `docs/test-vectors.json`, `packages/store/schema.sql` | Drafted by AI from `docs/spec.md` |
| `package.json`, `tsconfig.base.json`, `.env.example`, `.gitignore`, `.editorconfig` | Drafted by AI |
| `apps/web/**` (Next.js app, components, lib, tests) | Written by AI agents from the issue specs; reviewed by an independent AI reviewer agent and run through lint, typecheck and tests |
| `services/api/**` (Express routes, indexer, x402 paywall, demo pay, tests) | Written by AI agents from the issue specs; reviewed by an independent AI reviewer agent |
| `services/settlement/**` (scheduler, scoring, picks and results jobs, swap executor, ENS records, tests) | Written by AI agents from the issue specs; reviewed by an independent AI reviewer agent |
| `services/ghost/**` (FastAPI routes, vault, brain, backtest, refunds, fortunes, tests) | Written by AI agents from the issue specs; reviewed by an independent AI reviewer agent |
| `packages/protocol/**`, `packages/store/**` | Written by AI agents from `docs/contracts/` and `docs/test-vectors.json`; reviewed by an independent AI reviewer agent |
| `scripts/**` (topics, accounts, ENS setup, negative test, e2e watcher, seed, pay, live) | Written by AI agents from the issue specs; reviewed by an independent AI reviewer agent |
| `tests/xlang/**` | Written by AI agents; cross-language hash agreement harness |
| `deploy/**`, `.github/**`, `docs/deploy.md`, `docs/x402.md` | Drafted by AI |
| `FEEDBACK.md` | Drafted by AI from live probe results recorded in issue comments |
