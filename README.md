# Ghost Race

A five-minute ETH market race against a ghost trader. The ghost seals its move on Hedera before you pick. After the round, your browser can check the seal and the score against public evidence.

Built for the **Classic** track at ETHGlobal Agentic Markets 2026. Payments use testnet HBAR. [Track and AI attribution](AI_USAGE.md) · [Event rules](https://ethglobal.com/events/agenticmarkets/info/details)

**Judging? Start with the [two-minute judge walkthrough](docs/judge.md).** Spectators can replay a settled round, verify its seal, and try the tamper switch without connecting a wallet.

[App](https://ghost-race-psi.vercel.app) · [Live race](https://ghost-race-psi.vercel.app/live) · [Verify](https://ghost-race-psi.vercel.app/verify) · [Ledger](https://ghost-race-psi.vercel.app/ledger) · [API health](https://ghost-race.onrender.com/api/health)

[![Ghost Race's Verify page showing a revealed round and its on-chain checks](docs/media/verify.png)](docs/judge.md#two-minute-review)

## Try it

1. Open [Verify](https://ghost-race-psi.vercel.app/verify) and select the latest scored round. Check that the commitment matches the reveal.
2. Turn on **Tamper test**. The browser changes a local copy of the salt, and the commitment check fails. Turn it off to restore the original proof.
3. To enter the race, [connect HashPack](https://ghost-race-psi.vercel.app/connect) with funded Hedera testnet HBAR and pick **UP** or **DOWN** during the 60-second entry window. The entry fee is 0.5 HBAR. **SIT** watches for free. [Wallet setup](docs/wallet.md)

## How it works

1. **Seal.** At T−60 s the ghost posts `sha256(JCS(plan) | salt)` to the Hedera commits topic. The exact encoding is in [docs/contracts/protocol.md](docs/contracts/protocol.md).
2. **Race.** You pick UP, DOWN or SIT within the entry window. Open and close prices are two Uniswap API quotes, so both sides are scored on the same public numbers.
3. **Reveal.** After the close, the ghost publishes its plan and salt. A directional plan can trigger a guarded testnet swap. A FLAT plan skips execution.
4. **Verify.** Your browser recomputes the hash from Mirror Node data and turns the checks green only if the revealed move matches what was sealed. The tamper control shows a failing check on purpose.

Also: **Ghost's Fortune**, a side mode where the same seal backs a checkable next-day call, bought with x402. The ghost lives at an ENSv2 name. Its hot key writes a text record; the payout address is the thing the negative test checks.

## How the ghost decides

At the seal, the ghost computes the ETH price return over the last 15 minutes in basis points. A logistic momentum model maps it to `pUp`. The plan chooses UP at `pUp ≥ 0.55`, DOWN at `pUp ≤ 0.45`, and FLAT between those thresholds. A directional plan sizes the order from its confidence and the per-swap cap. The live coefficients are zero, so current rounds seal FLAT at `pUp = 0.5000`. [Momentum model](services/ghost/src/ghost/brain/momentum.py) · [Plan and thresholds](services/ghost/src/ghost/brain/plan.py) · [Backtest](docs/backtest.md)

## How money moves

- An x402 payment sends testnet HBAR from the player to the ghost's Hedera account. A player gets the entry fee back when they beat the ghost or the round is void. Fortune purchases are separate. [Rules](docs/contracts/protocol.md) · [Payment flow](docs/x402.md)
- The ledger records HCS publishing fees paid by the ghost or operator. It separates HBAR costs and revenue in tinybar from Sepolia gas in wei. Team wallets are excluded from outside revenue and payer counts. [Live ledger](https://ghost-race-psi.vercel.app/ledger) · [Ledger implementation](services/settlement/src/ledger.ts)
- Opening and closing Uniswap quotes determine round scores. A directional plan is eligible for a Sepolia swap only after spending, slippage and price checks. Verify shows why a swap was skipped. [Guardrails](services/settlement/src/guardrails.ts) · [Swap executor](services/settlement/src/swap.ts)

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
| [docs/judge.md](docs/judge.md) | Two-minute hosted review and transaction evidence |
| [docs/submit.md](docs/submit.md) | ETHGlobal requirements, partner evidence and remaining submission steps |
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

Live topic IDs, message counts and quote IDs are recorded in [docs/live.md](docs/live.md).

| Prize | How we used it | Files | Live IDs | Explorer links |
| --- | --- | --- | --- | --- |
| Hedera | HCS proofs and x402 receipts | [HCS writer](services/ghost/src/ghost/hcs.py), [Verify](packages/protocol/src/verify.ts) | [Topics and accounts](#hedera-testnet-evidence) | [Public ledger](https://ghost-race-psi.vercel.app/ledger) |
| Build with Uniswap | Mainnet WETH/USDC quotes score each round | [Quotes](services/settlement/src/uniswap.ts), [Swaps](services/settlement/src/swap.ts) | [Quote IDs](docs/live.md#latest-quotes) | [Live Verify](https://ghost-race-psi.vercel.app/verify) |
| AI Agents with ENSv2 | A scoped hot key writes `ghostrace.record` | [Writer](services/settlement/src/ens.ts), [Resolver](apps/web/lib/ens.ts) | `moth.ghost-run.eth` | [Rejected payout write](#ens-evidence) |

### Hedera testnet evidence

- Seals and reveals are published to the [commits topic](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11729595).
- Quotes, picks, results and settlements are published to the [rounds topic](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11729596).
- Revenue and costs are published to a topic that accepts the ghost or operator signer. [Ledger topic](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11729597).
- The ghost and operator accounts are on testnet. CLI payments and a winning-pick refund settled over x402. [Ghost account](https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11729591) · [Operator account](https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11717277) · [x402 flow](docs/x402.md)

### Uniswap evidence

The December 4 probe quoted 1 WETH at 1583.77 USDC on Ethereum mainnet. Sepolia and Unichain Sepolia also returned quotes from thin pools. Directional plans can send a Sepolia swap through Permit2 after the kill switch, spend caps and slippage checks pass. The live ghost seals FLAT, so there is no swap transaction to link. [Quote request](https://github.com/Dijo-404/ghost-race/blob/60b8b18a47169d36588fc10ee488710c5681a4a5/services/settlement/src/uniswap.ts#L147-L172) · [Swap request](https://github.com/Dijo-404/ghost-race/blob/60b8b18a47169d36588fc10ee488710c5681a4a5/services/settlement/src/uniswap.ts#L187-L196) · [Dated probe log](FEEDBACK.md)

### ENS evidence

The app resolves `moth.ghost-run.eth` on Sepolia. The hot key wrote `ghostrace.record`, and its payout address change reverted with `EACUnauthorizedAccountRoles`. [Failed `setAddr` transaction](https://sepolia.etherscan.io/tx/0xc0619bd3e1aa297fdf42b480fabbc65444e842b210aa0175ab2330c551e5b41d).

## What is live

- **Testnet only.** No real-value payouts. The swap leg runs on Sepolia, and the Hedera money is testnet HBAR.
- **Small samples.** A handful of rounds proves nothing about long-run skill. Every metric shows its sample size `n`.
- **Scoring is quote-based.** Swap profit and loss is never presented as performance. Performance comes only from the two Uniswap quotes per round.
- **Thin pools.** Sepolia pools are thin, so testnet swaps can be skipped or fail. A skipped swap is shown as "Swap skipped." in Verify; it is not hidden.
- **Free picks are not public.** With `X402_ENABLED=false`, entries get a `free-` payment ID. Settlement does not write them to HCS and books no ledger entry. Those picks are for playtesting only.
- **WalletConnect pairing starts in production.** The site creates a HashPack pairing link. CLI-paid entries and fortunes settled on testnet. Browser payment through HashPack is tracked separately. [Wallet verification](https://github.com/Dijo-404/ghost-race/issues/48)
- **Live evidence.** The hosted app reads production rounds. The race loop on HCS, CLI-paid entries, a refund, a paid fortune, ENS writes and the failed `setAddr` are recorded in [docs/live.md](docs/live.md). A browser HashPack payment and a Sepolia swap remain unverified.
- **The ghost seals FLAT.** All 12 rounds in the recorded live run show `swap_skipped` (`not_planned`) in Verify. A separate held-out ETH/USD check returned Brier 0.2497 against 0.2500 for a fixed 50% probability (`n=5,760`). Deployment kept the existing coefficients. See [docs/backtest.md](docs/backtest.md).
- **Ledger rules.** Revenue and cost are in tinybar. Sepolia gas is shown separately and never added to tinybar. The operator and seeded test players are excluded from revenue and listed as `teamAccounts` in the [live ledger API](https://ghost-race.onrender.com/api/ledger).
- **Prize claims follow the evidence.** The ledger showed zero distinct outside payers on December 6, so Most Profitable Agent stays unclaimed. Smartest DeFi Agent requires an executed Hedera DeFi action. The recorded swap path is Sepolia, and current rounds skip it. [Partner requirements and submission checklist](docs/submit.md)
- **ENS scope.** Confirmed live: the ghost hot key holds `setText` on `ghostrace.record` only (a per-key grant) and cannot write `addr`; its `setAddress` call reverted with `EACUnauthorizedAccountRoles` (see the failed `setAddr` transaction in [docs/live.md](docs/live.md)).

## License

[MIT](LICENSE)
