# Submission tracker

Submit by Sunday 6 Dec 2026, 19:30 IST (internal target). Hard deadline 22:30 IST (12:00 pm EST). Source checklist: `docs/spec.md` "Submission checklist and risks".

Status values: `open`, `done`, `pending #N` (waits on another issue), `fill from playtest log` (needs the real payer count from #68).

Single source for the how-we-used-it text: the README prize map (#64). Copy any change there into the sections below verbatim.

## Tracker

| Checklist item | Owner | Issue | Evidence location | Status |
| --- | --- | --- | --- | --- |
| Public repo with steady commit history since kickoff | Gokul | #67 | `git log --oneline` on `main` | open |
| README: pitch, live app link, architecture diagram, sponsor table, honest limits | Divesh | #64 (diagram #62) | `README.md` | open |
| Live IDs listed: three topic IDs, ghost account, ENS name, quote IDs, swap transaction, failed `setAddr` transaction | Divesh | #57 | `README.md` live IDs section | open |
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

Ghost Race's ghost is a Hedera testnet account (account ID: fill from #57). It takes x402 entry fees and fortune sales from outside players, and pays its own refunds and its own commit and reveal HCS fees; the operator account pays `rounds` and `ledger` fees. Sealed commits and reveals go to the `commits` topic; quotes, picks, results and settlements to `rounds`; ledger entries to `ledger`. `GET /api/ledger` counts `totals.distinctOutsidePayers`, the distinct outside accounts with settled payments (`isTeam: false`); revenue sums into `revenueTinybar`. Gas (`gasCostWei`) stays in wei and is never added to tinybar totals. Mirror Node confirms each payment settled, and every entry links to HashScan. Details: [FEEDBACK.md](https://github.com/Dijo-404/ghost-race/blob/main/FEEDBACK.md) and the [README prize map](https://github.com/Dijo-404/ghost-race/blob/main/README.md#prize-map).

## Uniswap

Every round is priced by Uniswap Trading API quotes (`POST /quote`, WETH to USDC, mainnet `chainId: 1`). Each quote is logged with its `quoteId`, `amountOut` and request time to the `rounds` topic. The ghost executes its sealed plan as a testnet swap through the same API. Its swap transaction hash goes into the reveal message. All calls share one client and one token bucket under the per-key Uniswap rate limit. A skipped swap shows as `swap_skipped` with its `swapError`; we never fake a swap. Details: [FEEDBACK.md](https://github.com/Dijo-404/ghost-race/blob/main/FEEDBACK.md) and the [README prize map](https://github.com/Dijo-404/ghost-race/blob/main/README.md#prize-map).

## ENS

The ghost lives at the ENSv2 name `moth.<parent>.eth` on Sepolia (parent name: fill from #52). The frontend reads its payout address, endpoints and Hedera IDs from records, never hard-coded. A scoped hot key writes `ghostrace.record` only (`setText`). The demo shows the hot key's `setAddr` attempt, which reverts; its transaction hash (fill from #57) is linked in the README prize map. Details: [FEEDBACK.md](https://github.com/Dijo-404/ghost-race/blob/main/FEEDBACK.md) and the [README prize map](https://github.com/Dijo-404/ghost-race/blob/main/README.md#prize-map).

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
