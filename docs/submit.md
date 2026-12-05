# Submission tracker

Submit by Sunday 6 Dec 2026, 19:30 IST (internal target). Hard deadline 22:30 IST (12:00 pm EST). Source checklist: `docs/spec.md` "Submission checklist and risks".

Status values: `open`, `done`, `pending #N` (waits on another issue), `fill from playtest log` (needs the real payer count from #68).

Single source for the how-we-used-it text: the README prize map (#64). Copy any change there into the sections below verbatim.

## Tracker

| Checklist item | Owner | Issue | Evidence location | Status |
| --- | --- | --- | --- | --- |
| Public repo with steady commit history since kickoff | Gokul | #67 | `git log --oneline` on `main` | open |
| README: pitch, live app link, architecture diagram, sponsor table, honest limits | Divesh | #64 (diagram #62) | `README.md` | open |
| Live IDs listed: three topic IDs, ghost account, ENS name, quote IDs, swap transaction, failed `setAddr` transaction | Divesh | #57 | `README.md` live IDs section, `docs/live.md` | pending swap transaction (#57) |
| `FEEDBACK.md` committed and Uniswap feedback form sent | Gokul | #63 | `FEEDBACK.md` | open |
| `AI_USAGE.md` plus any spec or prompt files | Dijo | #65 | `AI_USAGE.md` | open |
| `CONTINUITY.md` and `pre-hackathon` tag, only if we reuse AlphaProof code | Dijo | #65 | `CONTINUITY.md`, tag `pre-hackathon` | pending #65 |
| Backtest report showing the chosen model against its baselines | Dijo | #17 | Report path set by #17 | open |
| Demo video: 2–4 min, at least 720p, real voice, no speed-up | Divesh | #66 | Video link in `README.md` | open |
| Dashboard form: Hedera, Uniswap and ENS selected, each with how we used it plus feedback | Divesh | #67 | "Hedera", "Uniswap", "ENS" sections below | open |
| Services running and monitored through 10 Dec | Gokul | #61 | Uptime monitor (#61) | open |

## Dashboard form

- Partners: Hedera, Uniswap, ENS. Hedera's two tracks count as one partner.
- Track: pending #65 (Classic or Continuity).
- Finalist option: pending #65. Continuity gets no partner prize or Finalist option unless partners confirm eligibility.
- Most Profitable Agent: see the rule below.
- Divesh presses submit and selects partners.

## Most Profitable Agent claim rule

Claim Most Profitable Agent only if `GET /api/ledger` returns `totals.distinctOutsidePayers` of 15 or more. That count uses settled payments with `isTeam: false`; accounts in `teamAccounts` are excluded. Otherwise the form says the prize is not claimed. Current value: fill from playtest log (#68). Never estimate the count.

Smartest DeFi Agent does not depend on payer count.

## Hedera

Hedera Consensus Service is the public record. The `commits` topic holds the sealed commit and the reveal. The `rounds` topic holds quotes, picks, results and settlements, and the `ledger` topic holds revenue and cost entries (threshold key of ghost and operator). Paid routes use x402 with the Blocky402 facilitator on Hedera testnet, and paid entries settle live.

Live IDs (from docs/live.md, Mirror Node data at consensus timestamp 1796460665.750115443): topics `0.0.11729595` (commits, 37 messages), `0.0.11729596` (rounds, 75 messages), `0.0.11729597` (ledger, 86 messages); ghost account `0.0.11729591`; operator account `0.0.11717277`. Example x402 payment transaction `0.0.7162784@1796457303.423430035`. Refund for a winning pick in round `r-2026-12-05T08:15Z`: transaction `0.0.11729591@1796458811.549727201`, confirmed on the Mirror Node.

Details: [FEEDBACK.md](https://github.com/Dijo-404/ghost-race/blob/main/FEEDBACK.md) and the [README prize map](https://github.com/Dijo-404/ghost-race/blob/main/README.md#prize-map).

## Uniswap

Uniswap Trading API prices each round: opening and closing quotes, WETH to USDC on Ethereum mainnet (`QUOTE_CHAIN_ID=1`). The ghost's revealed plan executes as a testnet swap on Sepolia (`SWAP_CHAIN_ID=11155111`) through the Sepolia router, with Permit2 approvals. Every swap passes the guardrails (kill switch, per-swap and daily caps, slippage) before it is sent.

Live facts: the 2026-12-04 probe (quote calls only, no quote ID recorded for it) returned 1583.77 USDC for 1 WETH on mainnet; Sepolia and Unichain Sepolia quotes returned, and the probe calls those pools thin. Live round quote IDs are in docs/live.md, for example the open quote `01a24560-cc39-8000-8019-c73f77dc0100` for round `r-2026-12-05T08:45Z` (amount out 1410372864, raw units). No swap transaction hash or approval is recorded yet: docs/live.md lists no swap, so the swap is pending.

Details: [FEEDBACK.md](https://github.com/Dijo-404/ghost-race/blob/main/FEEDBACK.md) and the [README prize map](https://github.com/Dijo-404/ghost-race/blob/main/README.md#prize-map).

## ENS

The ghost has an ENSv2 name on Sepolia. The hot key is meant to write the `ghostrace.record` text record only, and the negative run below tests that it cannot change the payout address. The frontend resolves the name and reads the record instead of hard-coding it.

Live facts: parent name `ghost-run.eth` (registered on Sepolia, reported by the team; not checked from this repo). Ghost name `moth.ghost-run.eth`, with `ghostrace.record` written live (docs/live.md, ENS name). Resolver `0xadFf96815051fD1Cb5C0f5c68b98F60eE747E149` (`scripts/src/ens.ts`). The hot key's `setAddr` was rejected as expected, reverting with `EACUnauthorizedAccountRoles`: transaction `0xc0619bd3e1aa297fdf42b480fabbc65444e842b210aa0175ab2330c551e5b41d` (docs/live.md, Failed setAddr).

Details: [FEEDBACK.md](https://github.com/Dijo-404/ghost-race/blob/main/FEEDBACK.md) and the [README prize map](https://github.com/Dijo-404/ghost-race/blob/main/README.md#prize-map).

## Human tracker rows

| When | Item | Owner | Issue | Status |
| --- | --- | --- | --- | --- |
| Friday | ENSv2 workshop attended; mentor questions asked | All | #52 | open |
| Saturday | Playtest consent recorded before the 18:00–21:00 IST playtest | All | #68 | open |
| Saturday | Competitor re-scan around 20:00 IST | All | none | open |
| Pre-submit | 24-hour live soak; restarts logged | Gokul | #61 | open |
| Sunday | Rehearse the 4-minute demo and the 3 common judge questions | Divesh with all | #66 | open |
| Sunday | Submit on the dashboard; select partners; Finalist option; mentor eligibility answers | Divesh | #67 | open |

## Cut list

Stretch items go if not done by Saturday 21:00 IST: ghost personalities (no issue yet), open registration, HTS trophy NFTs (no issue yet), replay animation (#71). If running late, drop Ghost's Fortune (#44), then the profile chart (#45). Never drop Verify (#42).
