# Ghost Race

A 5-minute market race between you and an AI "ghost" trader whose move is sealed on Hedera before the round opens. Anyone can prove afterwards that the ghost never changed it.

Built for the ETHGlobal Agentic Markets hackathon. Testnet only, no real money.

## How it works

1. **Seal.** At T−60 s the ghost posts `sha256(plan + salt)` to a Hedera Consensus Service topic.
2. **Race.** You swipe UP, DOWN or SIT within the entry window. Open and close prices come from the Uniswap API, so both sides are scored on the same public numbers.
3. **Reveal.** The ghost publishes its plan and salt and executes the plan as a testnet swap.
4. **Verify.** Your browser recomputes the hash from Mirror Node data and turns green only if the ghost's move matches what it sealed.

Also: **Ghost's Fortune**, a side mode where the same seal backs a checkable next-day call sold for a few cents over x402. The ghost lives at an ENSv2 name whose record its hot key can update but whose payout address it cannot touch.

## Layout

```text
apps/web/               Next.js frontend: race, fortune, verify, profile, ledger
services/ghost/         Python (FastAPI): brain, commit/reveal, fortunes, refunds
services/settlement/    TypeScript: scheduler, Uniswap, scoring, swap, ENS records
services/api/           TypeScript (Express): x402 routes, read routes, indexer
packages/protocol/      Shared hashing, schemas, scoring, verify rules
packages/store/         Shared Postgres schema and queries
scripts/                Topics, accounts, ENS setup, negative test, playtest seeding
docs/                   spec, contracts, test vectors
```

## Docs

| File | Purpose |
| --- | --- |
| [docs/spec.md](docs/spec.md) | Full technical design |
| [docs/contracts/protocol.md](docs/contracts/protocol.md) | Hashing, topics, messages, scoring, verify rules |
| [docs/contracts/api.md](docs/contracts/api.md) | Public HTTP API |
| [docs/contracts/internal.md](docs/contracts/internal.md) | Service-to-service API and ownership |
| [docs/test-vectors.json](docs/test-vectors.json) | Hash conformance suite for every language |
| [packages/store/schema.sql](packages/store/schema.sql) | Cache schema |

## Getting started

Requires Node 22+, npm 10+, Python 3.12+ and [uv](https://docs.astral.sh/uv/).

```bash
cp .env.example .env
npm install
npm run build
npm test
cd services/ghost && uv sync && uv run pytest
```

Each package documents its own run commands in its README.

## Working on this repo

Work is split into 79 independent, labelled [GitHub issues](https://github.com/Dijo-404/ghost-race/issues) grouped into three [milestones](https://github.com/Dijo-404/ghost-race/milestones): M1 core loop (Fri 4 Dec), M2 features (Sat 5 Dec), M3 submission (Sun 6 Dec). Filter by `area:*`, `p0`/`p1`/`stretch`, `agent-ready` and `human`. Read [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md) before claiming one.

## Honest limits

- Testnet only. No real-value payouts.
- A small number of rounds proves nothing about long-run skill; every metric shows its sample size.
- Swap profit and loss is never presented as performance. Performance comes only from quote-based scoring.

## Prize map

Filled in as work lands: prize, files, live IDs, explorer links.

| Prize | Files | Live IDs |
| --- | --- | --- |
| Hedera | TBD | TBD |
| Uniswap | `services/settlement/src/uniswap.ts` | TBD |
| ENS | TBD | TBD |

## License

[MIT](LICENSE)
