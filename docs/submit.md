# ETHGlobal submission

Submit through the Hacker Dashboard by **December 6, 2026 at 22:30 IST (17:00 UTC)**. Select up to three partner prizes. The event requires a project description, a repository with development history, and a **2–4 minute** demo video. The video must be at least **720p** with a real speaker and no sped-up footage. [Submission rules](https://ethglobal.com/events/agenticmarkets/info/details)

## Evidence checklist

| Item | Status | Evidence or next action |
| --- | --- | --- |
| Project name and pitch | Ready | **Ghost Race**. Race a ghost trader whose decision is sealed on Hedera before entries open and verifiable in a browser after close. |
| Public source and history | Ready | [Repository](https://github.com/Dijo-404/ghost-race) · [Commit history](https://github.com/Dijo-404/ghost-race/commits/main) · [MIT license](../LICENSE) |
| Working live demo | Ready | [Hosted app](https://ghost-race-psi.vercel.app) · [Two-minute judge walkthrough](judge.md) |
| Setup, architecture, decisions, and economic model | Ready | [README](../README.md) · [Architecture diagrams](architecture.md) · [Run guide](run.md) |
| Pinned proof | Ready | [Round, HCS, payments, costs and ENS evidence](judge.md#on-chain-evidence) |
| Track and reuse disclosure | Ready | Classic. First tracked project commit is December 4. AlphaProof is outside this submission. [Track](../AI_USAGE.md#track) |
| AI attribution and spec-driven artifacts | Ready | [AI usage](../AI_USAGE.md) · [Spec](spec.md) · [Prompts and planning references](prompts/README.md) |
| Demo video | Team action | Record and upload from the [three-minute script](demo.md). Add its URL to the README once published. |
| Uniswap feedback form | Team action | Submit the [prepared answers](../FEEDBACK.md#form-text) and include the [public feedback file](https://github.com/Dijo-404/ghost-race/blob/main/FEEDBACK.md). [Official form](https://developers.uniswap.org/hackathon-feedback) |
| Live HashPack browser payment | Open | Check the funded wallet flow and save the transaction ID. [#48](https://github.com/Dijo-404/ghost-race/issues/48) |
| Two teammate wallet walkthroughs | Open | Record the two dry runs after their wallet approvals. [Playtest](playtest.md) · [#68](https://github.com/Dijo-404/ghost-race/issues/68) |
| Uptime through judging | Monitoring configured | [API health](https://ghost-race.onrender.com/api/health) · [Workflow](../.github/workflows/uptime.yml) |

## Partner evidence and eligibility

### Hedera

Ghost Race uses HCS for round commits, reveals, quotes, picks and settlements. A third topic records revenue and costs. The ghost account received CLI-signed x402 testnet fees and a player refund is confirmed. The README covers setup, architecture, decisions and the economic model. [Hedera evidence](../README.md#hedera-testnet-evidence) · [HashScan and Mirror Node receipts](judge.md#on-chain-evidence)

- **Most Profitable Agent stays unclaimed.** Hedera requires outside payment and a demonstrated expense. The team also set a threshold of 15 distinct outside payers. `GET /api/ledger` reported `totals.distinctOutsidePayers: 0` on December 6. Team payments do not count. [Ledger](https://ghost-race.onrender.com/api/ledger) · [Partner requirements](https://ethglobal.com/events/agenticmarkets/prizes)
- **Smartest DeFi Agent stays unclaimed.** Hedera requires an agent to execute a DeFi action on Hedera. Ghost Race shows live Hedera sealing and settlement. Its swap path targets Sepolia, and the verified round skipped the swap. [Partner requirements](https://ethglobal.com/events/agenticmarkets/prizes)

### Uniswap

**Build with Uniswap** is the Classic-track prize name. The settlement service calls the Trading API for WETH/USDC quotes at round open and close. Those quotes determine the score. A separate guarded path can execute directional plans on Sepolia. The recorded run shows `swap_skipped`. The partner requires the public repo, integration code links, root `FEEDBACK.md`, and a submitted feedback form that links to that file. [Quote client](../services/settlement/src/uniswap.ts) · [Swap executor](../services/settlement/src/swap.ts) · [Feedback](../FEEDBACK.md) · [Partner requirements](https://ethglobal.com/events/agenticmarkets/prizes)

### ENS

The ghost resolves as `moth.ghost-run.eth` on Sepolia. The live ghost profile reads its record. A delegated hot key updates `ghostrace.record`, and a payout-address write by that key reverted. Include the live profile URL in the submission to demonstrate resolution. [Live profile](https://ghost-race-psi.vercel.app/ghost) · [Read path](../apps/web/lib/ens.ts) · [Write path](../services/settlement/src/ens.ts) · [Rejection transaction](https://sepolia.etherscan.io/tx/0xc0619bd3e1aa297fdf42b480fabbc65444e842b210aa0175ab2330c551e5b41d) · [Partner requirements](https://ethglobal.com/events/agenticmarkets/prizes)

## If selected for finalist judging

The live presentation is four minutes followed by three minutes of questions. Use the hosted proof round and keep the [demo script](demo.md#judge-questions) open. [Judging rules](https://ethglobal.com/events/agenticmarkets/info/details)
