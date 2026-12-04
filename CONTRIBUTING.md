# Contributing

## Setup

```bash
cp .env.example .env
npm install
cd services/ghost && uv sync
```

Node 22+, npm 10+, Python 3.12+, uv. All keys stay in `.env`, which is gitignored. Everything runs on testnets; never put a mainnet key in this project.

## How work is organised

- One GitHub issue is one independently shippable task. Labels: `area:*` (which folder), `milestone` (Friday core loop, Saturday features, Sunday submission), `p0` / `p1` / `stretch`, `agent-ready` (self-contained, safe to claim), `blocked` (needs a human or an outside answer).
- Claim, branch, commit, push and PR exactly as described in [AGENTS.md](AGENTS.md).
- Issues link the contracts in `docs/contracts/`. Build against the contract and mock the other side so nobody waits on anybody.

## Branches and commits

- Branch: `<area>/<slug>-<issue>`.
- Commit: `<area>: <imperative summary> (#issue)`. Small, frequent, pushed immediately.
- Merge by rebase or merge commit. Do not squash.
- Lockfile conflicts: take either side, then run `npm install` and commit the result.

## Tests

| Where | Command |
| --- | --- |
| TypeScript packages | `npm test` from the root or the package |
| Python ghost service | `cd services/ghost && uv run pytest` |
| Lint and types | `npm run lint && npm run typecheck`, `uv run ruff check` |

Verify-related code needs negative tests: every rule must be shown to fail when its input is tampered with.

## Layout and naming

Folders and files use one or two lowercase words (`seal.py`, `uniswap.ts`, `verify`). Components in `apps/web` use PascalCase files. No file without a clear single purpose.

## Changelog

User-visible changes go under `[Unreleased]` in [CHANGELOG.md](CHANGELOG.md) in the same PR.

## License

By contributing you agree your work is released under the [MIT License](LICENSE).
