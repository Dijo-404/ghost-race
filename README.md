<p align="center">
  <a href="docs/judge.md"><img src="docs/media/readme-banner.webp" alt="Ghost Race judge walkthrough" width="100%"></a>
</p>

<p align="center">
  <strong>Race an ETH trader that seals its move before you pick.</strong><br>
  Five-minute rounds, Hedera testnet payments, and public proofs you can check in your browser.
</p>

<p align="center">
  <strong><a href="docs/judge.md">Judging? Start with the two-minute walkthrough</a></strong><br>
  Replay a settled round and test its proof without a wallet.
</p>

<p align="center">
  <a href="#try-it">Try it</a> ·
  <a href="#proof">Proof</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#prize-map">Prize map</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#docs">Docs</a>
</p>

<p align="center">
  <a href="https://ghost-race-psi.vercel.app">App</a> ·
  <a href="https://ghost-race-psi.vercel.app/live">Live race</a> ·
  <a href="https://ghost-race-psi.vercel.app/verify">Verify</a> ·
  <a href="https://ghost-race-psi.vercel.app/ledger">Ledger</a> ·
  <a href="https://ghost-race.onrender.com/api/health">API health</a>
</p>

<p align="center">
  <a href="#hedera-testnet-evidence"><img src="https://img.shields.io/badge/Hedera-Testnet-5444a8" alt="Hedera Testnet"></a>
  <a href="#uniswap-evidence"><img src="https://img.shields.io/badge/Uniswap-Trading%20API-a33c83" alt="Uniswap Trading API"></a>
  <a href="#ens-evidence"><img src="https://img.shields.io/badge/ENSv2-Sepolia-326cb6" alt="ENSv2 on Sepolia"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-41475e" alt="MIT License"></a>
</p>

<p align="center">
  Built for the Classic track at ETHGlobal Agentic Markets 2026.
  <a href="AI_USAGE.md">AI attribution</a> ·
  <a href="https://ethglobal.com/events/agenticmarkets/info/details">Event rules</a> ·
  <a href="docs/submit.md">Submission checklist</a>
</p>

## Try it

1. **Replay the race.** Follow a settled round from seal to result. A team wallet paid for one testnet entry. [Round replay](https://ghost-race-psi.vercel.app/replay/r-2026-12-06T11%3A50Z)
2. **Check the seal.** Confirm that the commitment matches. Turn **Tamper test** on to change a local copy of the salt and make the check fail. Turn it off to restore the proof. [Verify this round](https://ghost-race-psi.vercel.app/verify/r-2026-12-06T11%3A50Z)
3. **Follow the money.** Check team payments and costs on the public ledger. Open the ghost profile to see its ENS identity on Sepolia. [Ledger](https://ghost-race-psi.vercel.app/ledger) · [Ghost profile](https://ghost-race-psi.vercel.app/ghost)

Want to enter? Pick **UP** or **DOWN** during the 60-second entry window for 0.5 testnet HBAR. **SIT** watches for free. [Connect HashPack](https://ghost-race-psi.vercel.app/connect) · [Wallet setup](docs/wallet.md)

<table>
  <tr>
    <th width="33%">Round reveal</th>
    <th width="33%">Tamper test</th>
    <th width="33%">Public ledger</th>
  </tr>
  <tr>
    <td align="center"><a href="https://ghost-race-psi.vercel.app/reveal/r-2026-12-06T11%3A50Z"><img src="docs/media/round-reveal.webp" alt="Settled round showing the ghost's FLAT pick and the realized move" width="300"></a></td>
    <td align="center"><a href="https://ghost-race-psi.vercel.app/verify/r-2026-12-06T11%3A50Z"><img src="docs/media/verify-tamper.gif" alt="Verify passes before Tamper test and shows a commitment mismatch when enabled" width="300"></a></td>
    <td align="center"><a href="https://ghost-race-psi.vercel.app/ledger"><img src="docs/media/ledger.webp" alt="Public ledger separating outside revenue from Hedera publishing costs" width="300"></a></td>
  </tr>
  <tr>
    <td>See the ghost's revealed move and round result.</td>
    <td>Change the salt in your browser and see the seal fail.</td>
    <td>Check testnet revenue, fees, and payer counts.</td>
  </tr>
</table>

## Proof

[![Verify shows the matching Hedera commitment, revealed plan, and round checks](docs/media/verify.png)](https://ghost-race-psi.vercel.app/verify/r-2026-12-06T11%3A50Z)

Follow the matching records on the Hedera Mirror Node. The judge walkthrough also links the result, fee, refund and fortune proof. [Commitment #680](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11729595/messages/680) · [Reveal #683](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11729595/messages/683) · [All on-chain evidence](docs/judge.md#on-chain-evidence)

### Post-quantum proof

On Verify, **Check signature** checks a post-quantum ML-DSA-65 signature against the round evidence read by your browser. Turn on **Tamper test** to see the signature check fail, then turn it off to restore the original evidence. The signature authenticates Ghost Race's attestation of the settled round. Wallet transactions and chain consensus use their networks' existing cryptography. [Try it on the proof round](https://ghost-race-psi.vercel.app/verify/r-2026-12-06T11%3A50Z) · [How to verify the attestation](docs/deploy.md#post-quantum-round-attestations)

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

The Hedera topics are the source of truth. The Postgres cache can be rebuilt from the Mirror Node. Each topic's submit key is held by our services, so nobody else can write to it, and anyone can read all three through the Mirror Node. [Detailed architecture](docs/architecture.md)

<a href="docs/media/architecture-overview.svg">
  <img src="docs/media/architecture-overview.svg" width="100%" alt="Ghost Race architecture. The browser sends paid picks and fortunes to the API. Ghost and Settlement publish to Hedera, and Verify reads proof from the Mirror Node.">
</a>

<details>
<summary><strong>Round lifecycle</strong></summary>

<a href="docs/media/round-lifecycle.svg">
  <img src="docs/media/round-lifecycle.svg" width="100%" alt="Sequence diagram showing the ghost seal at T minus 60 seconds, the opening and closing Uniswap quotes, the reveal, and settlement on Hedera.">
</a>

[Round messages and timing](docs/architecture.md#diagram-b-one-round-t60-s-to-settle)

</details>

<details>
<summary><strong>Paid picks and refunds</strong></summary>

<a href="docs/media/paid-pick-flow.svg">
  <img src="docs/media/paid-pick-flow.svg" width="100%" alt="Flowchart showing x402 eligibility checks, wallet signing, Blocky402 settlement, handling of duplicate and replayed payments, and publication or refunds based on Mirror Node timestamps.">
</a>

[Payment and refund handoffs](docs/architecture.md#diagram-c-pick-refund-and-seal-failure-hand-offs)

</details>

<details>
<summary><strong>Verification and post-quantum proof</strong></summary>

<a href="docs/media/round-verification.svg">
  <img src="docs/media/round-verification.svg" width="100%" alt="Trust-boundary diagram showing six browser checks against Hedera evidence and an optional detached ML-DSA-65 signature verified locally against the pinned deployment key.">
</a>

[Verify trust boundary](docs/architecture.md#diagram-d-verify-trust-boundary)

</details>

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

## License

[MIT](LICENSE)
