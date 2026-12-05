# Ghost Race

A 5-minute market race between you and an AI "ghost" trader. The ghost's move is sealed on Hedera before the round opens, so anyone can check afterwards that it did not change the move. Built for the ETHGlobal Agentic Markets hackathon. Testnet only, no real money.

**Live app:** https://ghost-race-psi.vercel.app (web on Vercel). **API:** https://ghost-race.onrender.com/api/health (one free Render web service running the api, settlement and ghost, plus a free Render Postgres). Testnet only.

## How it works

1. **Seal.** At T−60 s the ghost posts `sha256(JCS(plan) | salt)` to the Hedera commits topic. The exact encoding is in [docs/contracts/protocol.md](docs/contracts/protocol.md).
2. **Race.** You pick UP, DOWN or SIT within the entry window. Open and close prices are two Uniswap API quotes, so both sides are scored on the same public numbers.
3. **Reveal.** After the close, the ghost publishes its plan and salt, and executes the plan as a guarded testnet swap.
4. **Verify.** Your browser recomputes the hash from Mirror Node data and turns the checks green only if the revealed move matches what was sealed. The tamper control shows a failing check on purpose.

Also: **Ghost's Fortune**, a side mode where the same seal backs a checkable next-day call, bought with x402. The ghost lives at an ENSv2 name. Its hot key writes a text record; the payout address is the thing the negative test checks.

## Architecture

| Component | Code | Job |
| --- | --- | --- |
| `ghost` | `services/ghost` (Python, FastAPI) | Plans, salts, commits and reveals, fortunes, refunds |
| `settlement` | `services/settlement` (TypeScript) | Round scheduler, price samples, Uniswap quotes, testnet swap, scoring, HCS publishing, ENS record |
| `api` | `services/api` (Express) | x402-gated pick and fortune routes, read routes, Mirror Node indexer |
| `web` | `apps/web` (Next.js) | Race, live, reveal, fortune, ghost, ledger and Verify screens |
| protocol | `packages/protocol` | Hashing (JCS), constants, scoring, verify rules, Mirror Node reader |
| store | `packages/store` | Postgres cache schema and queries |

The Hedera topics are the source of truth. The Postgres cache can be rebuilt from the Mirror Node. Each topic's submit key is held by our services, so nobody else can write to it, and anyone can read all three through the Mirror Node. The full diagrams (components, one round, pick hand-off, verify trust boundary) are in [docs/architecture.md](docs/architecture.md).

Components at a glance:

```mermaid
flowchart LR
    subgraph CLIENT["Player browser"]
        WEB["apps/web<br/>Next.js, Verify"]
        HP["HashPack wallet<br/>(client only)"]
    end

    subgraph OURS["Our services"]
        GHOST["ghost<br/>Python, FastAPI"]
        SETTLE["settlement<br/>TypeScript scheduler"]
        API["api<br/>Express, x402 routes, indexer"]
        PROTO["@ghost/protocol<br/>mirror reader, hashing, verify"]
        PG[("Postgres cache<br/>packages/store")]
        VAULT[("ghost vault<br/>secrets")]
    end

    subgraph HEDERA["Hedera network"]
        HCS["HCS topics<br/>commits, rounds, ledger"]
        MN["Mirror Node"]
        HS["HashScan"]
        HT["Hedera testnet<br/>HBAR accounts"]
    end

    UNI["Uniswap Trading API"]
    ENS["ENSv2 on Sepolia<br/>ghost name under the parent"]
    BLK["Blocky402<br/>x402 facilitator"]

    WEB -->|"pick and fortune calls with x402 payment"| API
    HP ---|"signs payments"| WEB

    API -->|"verify and settle payment"| BLK
    BLK -->|"settles HBAR"| HT
    API -->|"inserts picks and fortunes, indexes rounds and ledger"| PG
    API -->|"POST /fortunes, POST /refunds"| GHOST
    API -->|"reads"| PROTO

    SETTLE -->|"POST /commit, /reveal, /refunds"| GHOST
    GHOST -->|"POST /internal/swap"| SETTLE
    SETTLE -->|"quotes and testnet swap"| UNI
    SETTLE -->|"picks, kv, scoring state"| PG
    SETTLE -->|"reads payment status"| PROTO
    SETTLE -->|"setText ghostrace.record with hot key"| ENS

    GHOST -->|"salts and plans"| VAULT
    GHOST -->|"commit, reveal, fortune commit and reveal, refund cost"| HCS
    SETTLE -->|"quote, pick, result, settle, revenue, veto"| HCS

    PROTO -->|"reads"| MN
    HCS -->|"replicated to"| MN
    MN ---|"explorer links"| HS

    WEB -.->|"reads topics and messages"| MN
    WEB -.->|"resolves ghost name"| ENS
```

## Quickstart

Requires Node 22+, npm 10+, Python 3.12+ and [uv](https://docs.astral.sh/uv/). Full local run (Postgres, each service, the web app) and the mock-mode path are in [docs/run.md](docs/run.md).

```bash
cp .env.example .env        # fill in the names you need; never commit .env
npm install
npm run build
npm test
(cd services/ghost && uv sync && uv run pytest)
```

Mock mode needs no keys and no services: run `NEXT_PUBLIC_USE_MOCK=true npm run dev -w @ghost/web` and open http://localhost:3000. Next.js reads `.env` files only from `apps/web`, so the root `.env` does not reach the web app.

To run the stack, follow [docs/run.md](docs/run.md). The demo script is in [docs/demo.md](docs/demo.md). Each package documents its own commands and extension points in its README: [services/ghost](services/ghost/README.md), [services/settlement](services/settlement/README.md), [services/api](services/api/README.md), [apps/web](apps/web/README.md), [scripts](scripts/README.md), [packages/protocol](packages/protocol/README.md), [packages/store](packages/store/README.md).

## Docs

| File | Purpose |
| --- | --- |
| [docs/run.md](docs/run.md) | Local run: full stack and mock mode |
| [docs/demo.md](docs/demo.md) | Three-minute demo script and judge answers |
| [docs/architecture.md](docs/architecture.md) | Components, topics, sequence diagrams, Verify trust boundary |
| [docs/spec.md](docs/spec.md) | Full technical design |
| [docs/contracts/protocol.md](docs/contracts/protocol.md) | Hashing, topics, messages, scoring, verify rules |
| [docs/contracts/api.md](docs/contracts/api.md) | Public HTTP API |
| [docs/contracts/internal.md](docs/contracts/internal.md) | Service-to-service API and ownership |
| [docs/x402.md](docs/x402.md) | x402 on Hedera testnet: confirmed facts and open items |
| [docs/backtest.md](docs/backtest.md) | Backtest of the ghost's model (see its status there) |
| [FEEDBACK.md](FEEDBACK.md) | Dated log of Uniswap API probes and gaps |
| [docs/test-vectors.json](docs/test-vectors.json) | Hash conformance suite for every language |
| [packages/store/schema.sql](packages/store/schema.sql) | Cache schema |
| [AI_USAGE.md](AI_USAGE.md) | Which files were written or assisted by AI tools |

## Working on this repo

Work is split into labelled [GitHub issues](https://github.com/Dijo-404/ghost-race/issues) grouped into milestones. Read [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md) before claiming one.

## Prize map

Sponsor tracks we entered. Live IDs, message counts and quote IDs are generated from the Hedera Mirror Node (testnet) into [docs/live.md](docs/live.md). HashScan links were not checked from our build environment (HashScan returned HTTP 404 to non-browser clients), so open them in a browser to confirm.

| Prize | How we used it | Files | Live IDs | Explorer links |
| --- | --- | --- | --- | --- |
| Hedera (Most Profitable Agent and Smartest DeFi Agent, one partner) | Hedera Consensus Service is the public record. The `commits` topic holds the sealed commit and the reveal. The `rounds` topic holds quotes, picks, results and settlements, and the `ledger` topic holds revenue and cost entries (threshold key of ghost and operator). Paid routes use x402 with the Blocky402 facilitator on Hedera testnet, and paid entries settle live. | `services/ghost/src/ghost/hcs.py`, `services/settlement/src/hcs.ts`, `services/settlement/src/ledger.ts`, `services/api/src/indexer/`, `packages/protocol/src/mirror.ts`, `packages/protocol/src/verify.ts`, `scripts/src/topics.ts`, `scripts/src/accounts.ts`, `docs/x402.md` | Topics: `0.0.11729595` (commits, memo `ghost-race:commits`), `0.0.11729596` (rounds), `0.0.11729597` (ledger). Ghost account `0.0.11729591`. Operator account `0.0.11717277`. Message counts are in docs/live.md. | [commits](https://hashscan.io/testnet/topic/0.0.11729595), [rounds](https://hashscan.io/testnet/topic/0.0.11729596), [ledger](https://hashscan.io/testnet/topic/0.0.11729597), [ghost account](https://hashscan.io/testnet/account/0.0.11729591), [operator account](https://hashscan.io/testnet/account/0.0.11717277). x402 payments settle live; see [docs/x402.md](docs/x402.md). |
| Uniswap (Best Uniswap API integration) | Uniswap Trading API prices each round: opening and closing quotes, WETH to USDC on Ethereum mainnet (`QUOTE_CHAIN_ID=1`). The ghost's revealed plan executes as a testnet swap on Sepolia (`SWAP_CHAIN_ID=11155111`) through the Sepolia router, with Permit2 approvals. Every swap passes the guardrails (kill switch, per-swap and daily caps, slippage) before it is sent. | `services/settlement/src/uniswap.ts`, `services/settlement/src/swap.ts`, `services/settlement/src/guardrails.ts`, `scripts/src/route.ts`, `FEEDBACK.md` | Live facts (2026-12-04 probe, quote calls only): mainnet quote of 1 WETH to USDC returned 1583.77 USDC; Sepolia and Unichain Sepolia quotes returned, and the probe calls those pools thin. Live round quote IDs are listed in docs/live.md. No swap transaction hash or approval is recorded yet. | No swap has run live yet. |
| ENS (AI agents with ENSv2) | The ghost has an ENSv2 name on Sepolia. The hot key is meant to write the `ghostrace.record` text record only, and the negative run below tests that it cannot change the payout address. The frontend resolves the name and reads the record instead of hard-coding it. | `scripts/src/ens.ts`, `scripts/src/negative.ts`, `services/settlement/src/ens.ts`, `services/settlement/src/jobs/records.ts`, `apps/web/lib/ens.ts` | Parent name `ghost-run.eth` (registered on Sepolia, reported by the team; not checked from this repo). Ghost name `moth.ghost-run.eth`, with `ghostrace.record` written live. The resolver address is set in `scripts/src/ens.ts`. | The hot key's `setAddr` was rejected as expected (`EACUnauthorizedAccountRoles`): [0xc0619bd3e1aa297fdf42b480fabbc65444e842b210aa0175ab2330c551e5b41d](https://sepolia.etherscan.io/tx/0xc0619bd3e1aa297fdf42b480fabbc65444e842b210aa0175ab2330c551e5b41d). |

Which parts are live today: the three topics and the two accounts exist on Hedera testnet, the race loop has run there, paid x402 entries settle with refunds, and the ENS records are written on Sepolia. The quote probes ran against the real Uniswap API. No Sepolia swap has executed yet.

## Honest limits

- **Testnet only.** No real-value payouts. The swap leg runs on Sepolia, and the Hedera money is testnet HBAR.
- **Small samples.** A handful of rounds proves nothing about long-run skill. Every metric shows its sample size `n`.
- **Scoring is quote-based.** Swap profit and loss is never presented as performance. Performance comes only from the two Uniswap quotes per round.
- **Thin pools.** Sepolia pools are thin, so testnet swaps can be skipped or fail. A skipped swap is shown as "Swap skipped." in Verify; it is not hidden.
- **Free picks are not public.** With `X402_ENABLED=false`, entries get a `free-` payment ID. Settlement does not write them to HCS and books no ledger entry. Those picks are for playtesting only.
- **Browser payment is untested with a real wallet.** The web app builds a partially signed x402 v2 transfer for HashPack to sign, the same payload the CLI payer sends, and that payload settles through the facilitator (see [docs/x402.md](docs/x402.md)). No one has run it with a real HashPack wallet and a WalletConnect project yet.
- **Some live runs are pending.** Verified live on 2026-12-05: the race loop on HCS, paid entries through the facilitator, a refund, a paid fortune, the ENS records and a recorded failed `setAddr` (see [docs/live.md](docs/live.md)). Not yet run: a live Uniswap swap on Sepolia, a browser HashPack payment, and a hosted deploy.
- **The ghost does not trade yet.** Its momentum model still has placeholder coefficients (`a=0`, `b=0`), so it seals FLAT every round. In the 12-round live run every row shows Rule 6 as `swap_skipped` (`not_planned`) and a Brier score of 0.25. The Verify page shows this plainly; it is not hidden. An UP swap would also be vetoed on the current Sepolia pool, which prices ETH about 33 times above mainnet.
- **HashScan links.** HashScan pages render in a browser but answer HTTP 404 to curl, so a script cannot check them; they were opened in a browser on 2026-12-05.
- **Ledger rules.** Revenue and cost are in tinybar. Sepolia gas is shown separately and never added to tinybar. Team accounts are excluded from revenue: the operator 0.0.11717277 and the seeded test players 0.0.11741824, 0.0.11741879, 0.0.11741920, 0.0.11741996, 0.0.11742112, 0.0.11742113 and 0.0.11742114.
- **Prize claims need evidence.** We claim the Hedera Most Profitable Agent prize only with 15 or more distinct outside payers in `/api/ledger`.
- **ENS scope.** Confirmed live: the ghost hot key holds `setText` on `ghostrace.record` only (a per-key grant) and cannot write `addr`; its `setAddress` call reverted with `EACUnauthorizedAccountRoles` (see the failed `setAddr` transaction in [docs/live.md](docs/live.md)).

## License

[MIT](LICENSE)
