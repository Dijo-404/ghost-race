# Ghost Race + Ghost's Fortune — Technical Design

Dec 4, 2026 · @VerixAI

## Overview

Ghost Race is a 5-minute market race between a person and an AI "ghost" trader whose move is sealed on Hedera before the round opens; anyone can prove afterwards that the ghost never changed it. Ghost's Fortune is a side mode where the same ghost sells a sealed, checkable next-day call for a few cents.

**Problem.** Trading-bot track records are easy to fake: a bot can pick its trades after the fact, delete losers, or quietly edit its history. Logging decisions after they happen (what most Agentic Markets entries do) does not stop that.

**What we build**

- **The ghost:** an agent that posts `sha256(plan + salt)` to a Hedera Consensus Service (HCS) topic before each round, then reveals the plan and salt when the round closes.
- **The race:** the player swipes UP, DOWN or SIT within the entry window. Opening and closing prices come from the Uniswap API, so both sides are scored on the same public numbers.
- **Verify:** a button that recomputes the hash in the browser from Mirror Node data and turns green only if the ghost's move matches what it sealed.
- **Identity:** the ghost lives at an ENSv2 name whose win/loss record its own hot key can update, but whose payout address that key cannot touch.
- **Money:** entry fees and fortunes are paid to the ghost's own Hedera account over x402, and its revenue and costs are written to a public HCS ledger.

**Why it is new.** The 4 Dec competitor review found no public entry where a human races an AI whose move was sealed before the round. The closest, Verdict, commits a fixed trading rule, not a per-round move, and has no human opponent.

## Hackathon fit

Submissions close **Sunday 6 Dec 2026, 12:00 pm EST (22:30 IST)**, per ETHGlobal's official Agentic Markets info page; our internal submit target is **19:30 IST** that day.

**Track**

- **Classic (From Scratch)** if every line of Ghost Race code is written after kickoff. Projects built before the event cannot win partner prizes or Finalist on this track.
- **Continuity** if we reuse AlphaProof's model or code. Then tag the repo `pre-hackathon` before new work, document what existed, and ask Hedera, Uniswap and ENS to confirm prize eligibility (the rules say it "may vary by event and partner").

**Partner prizes** (we may select 3; a partner with several tracks counts as one)

| Partner prize | What in Ghost Race satisfies it |
| --- | --- |
| Hedera: Most Profitable Agent | Ghost has its own account, earns x402 entry fees and fortune sales from outside players, pays its own costs, ledger on HCS and HashScan |
| Hedera: Smartest DeFi Agent | Same Hedera pick also enters this track: ghost decides direction and size, executes within guardrails, every decision sealed first |
| Uniswap: Best Uniswap API integration | Every round is priced by Uniswap API quotes; the ghost executes its sealed plan as a real swap through the API |
| ENS: AI agents with ENSv2 | Ghost identity, endpoints and live record in ENSv2 records; scoped hot key with a recorded failed write to the payout address |

**Rules we must follow**

- Commit often: large single commits or missing history can disqualify.
- Add `AI_USAGE.md` naming files written or assisted by AI; commit any spec files or prompts used to drive Claude Code.
- Demo video 2–4 minutes, at least 720p, real voice, not sped up, not recorded on a phone.
- Only claim Most Profitable Agent if outside wallets actually paid (target: 15 or more distinct payer accounts).

## Game design

One global round runs every 5 minutes on ETH/USDC; the player pays a small testnet entry fee, and if they beat the ghost they get it back. Ghost's Fortune reuses the same seal for a slower, shareable bet.

### Ghost Race round loop

1. **Seal (T−60 s).** The ghost decides its plan for round `r`: direction (UP, DOWN or FLAT), probability of UP, size and slippage cap. It posts `commitment = sha256(plan + salt)` to the commits topic. The HCS consensus timestamp proves it was sealed before the round.
2. **Open (T0).** The settlement worker takes the opening Uniswap API quote and logs it to HCS.
3. **Entry window (T0 to T0+60 s).** The player swipes UP or DOWN and pays the entry fee over x402. Their pick is logged to HCS with the payment's transaction ID. SIT means watch for free.
4. **Race (T0 to T0+5 min).** The chart shows the player's line and the ghost's line as the price moves; the ghost's direction stays hidden.
5. **Close (T0+5 min).** The worker takes the closing quote and logs it.
6. **Reveal.** The ghost publishes `plan` and `salt`, executes its plan as a small swap through the Uniswap API on testnet, and logs the swap's transaction hash.
7. **Score and Verify.** Both sides are scored on the two logged quotes. The reveal card shows the result, and **Verify** recomputes everything in the browser.

### Scoring

- `move_bps = (close − open) / open × 10,000`, from the two logged quotes.
- Moves inside ±3 bps count as FLAT. A side is correct if its direction matches.
- The ghost also gets a Brier score from its stated probability of UP, so its calibration is public, not just its hit rate.

| Player | Ghost | Result | Entry fee |
| --- | --- | --- | --- |
| Correct | Wrong | **Player beats the ghost** | Refunded by the ghost ("beat the ghost, ride free") |
| Correct | Correct | Tie | Kept by the ghost |
| Wrong | Correct | Ghost wins | Kept by the ghost |
| Wrong | Wrong | Both lose | Kept by the ghost |

Refunds are the ghost's main cost, so its profit depends on being better than its players.

### Ghost's Fortune

1. The player taps **Buy a fortune** and pays a few cents' worth of testnet HBAR over x402.
2. The ghost writes a funny but objectively checkable claim, such as *"ETH will be lower than your ex's standards: below $X by 12:00 IST tomorrow."* The claim is always `asset + comparator + threshold + deadline`, with the joke wrapped around it.
3. The ghost seals `sha256(fortune + salt)` on HCS straight away. The player gets a sealed cookie card with the HCS link, but not the text.
4. At the deadline the worker takes a Uniswap API quote, the ghost reveals, and the cookie cracks open: "Called it" or "Wrong". **Verify** works the same way as in the race.
5. The card is shareable, and each fortune updates the ghost's public fortune hit rate.

Horizons are 24 hours by default, with a 10-minute "speed cookie" for the demo. A fortune is a cookie, not advice: no refunds, and the claim never mentions a specific user's money.

## System architecture

Three small services sit between the player and four external systems, and Hedera's HCS topics are the single source of truth.

&#91;embedded content: System architecture · 3 services, 4 external systems\]

Solid arrows are writes and calls. The dashed line is the player's browser reading Hedera directly, so Verify never depends on our servers; the browser also resolves the ghost's ENS name to find its topic IDs.

## Commit-reveal protocol

HCS is the source of truth: every commit, pick, quote, reveal and payment reference is an HCS message, and Verify trusts only HCS consensus timestamps, never our server's clock.

**Topics**

| Topic | Holds | Written by |
| --- | --- | --- |
| `commits` | Ghost commits and reveals (races and fortunes) | Ghost service |
| `rounds` | Opening and closing quotes, player picks, results | Settlement worker |
| `ledger` | Every revenue and cost entry for the ghost | Settlement worker, ghost service |

Each topic gets a submit key held by our services, so nobody else can write to it. Anyone can read it through the Mirror Node.

**Hashing**

- `salt` = 32 random bytes from a cryptographic RNG, hex-encoded, kept server-side until reveal.
- `commitment = sha256(utf8(JCS(plan)) + "|" + salt)`, where JCS is RFC 8785 canonical JSON, so the browser and the server hash identical bytes.
- Publish test vectors (`docs/test-vectors.json`) so judges can check the hash with any tool.

**Message schemas** (keep each under 1,024 bytes so it fits in one HCS message)

```json
{"v":1,"type":"commit","game":"race","id":"r-2026-12-05T10:05Z","ghost":"moth.<parent>.eth","commitment":"9f2c…","opensAt":"2026-12-05T10:05:00Z","closesAt":"2026-12-05T10:10:00Z"}
{"v":1,"type":"quote","id":"r-2026-12-05T10:05Z","phase":"open","chainId":1,"tokenIn":"WETH","tokenOut":"USDC","amountIn":"1000000000000000000","amountOut":"3412550000","quoteId":"…"}
{"v":1,"type":"pick","id":"r-2026-12-05T10:05Z","player":"0.0.123456","choice":"UP","paymentTx":"0.0.123456@1764929110.000000000"}
{"v":1,"type":"reveal","id":"r-2026-12-05T10:05Z","plan":{"dir":"DOWN","pUp":0.38,"sizeUsd":5,"maxSlipBps":50},"salt":"a71e…","swapTx":"0x…"}
{"v":1,"type":"ledger","kind":"revenue","source":"entry","amount":"50000000","unit":"tinybar","payer":"0.0.123456","tx":"…"}
```

A fortune commit uses `"game":"fortune"`. Its plan is `{asset, cmp, threshold, deadline, text}`.

**Verify rules** (the browser checks all of these; any failure shows red with the reason)

1. There is exactly one commit for this ghost and round ID. Two or more means the round is void and counts as a ghost loss, which stops the ghost from sealing both directions and revealing the better one.
2. The commit's consensus timestamp is earlier than `opensAt`.
3. Recomputing the hash from the revealed `plan` and `salt` gives exactly `commitment`.
4. The reveal arrived after `closesAt`. A missing reveal more than 10 minutes after close counts as a ghost loss.
5. The opening and closing quotes in `rounds` reproduce `move_bps` and the result shown on the card.
6. For the race only: `swapTx` exists on the testnet explorer and matches `dir` and `sizeUsd` within `maxSlipBps`. This check is shown as evidence, not used for scoring.

## Ghost brain

The ghost uses AlphaProof's model only if it beats a simple baseline on out-of-sample 5-minute data by Friday night; otherwise it runs a transparent momentum rule, and the README says so.

**Inputs**

- ETH/USDC prices sampled from Uniswap API quotes every 15 seconds. That stays well under the 6 requests per second limit shared with the settlement worker.
- Historical 1-minute ETH/USDC data already in AlphaProof's dataset, for training and backtests.

**Output for each round:** `pUp` (probability the price rises over 5 minutes), then `dir` = UP if `pUp` ≥ 0.55, DOWN if `pUp` ≤ 0.45, otherwise FLAT. `sizeUsd` scales with confidence, capped by guardrails.

**Selection test (Friday night, Dijo)**

| Candidate | Rule |
| --- | --- |
| AlphaProof model | Existing features and model, retargeted to a 5-minute horizon |
| Momentum baseline | Sign of the last 15-minute return; `pUp` from a logistic fit |
| Naive baseline | Always UP (`pUp` = base rate) |

Evaluate with walk-forward splits on the most recent weeks. Report hit rate, Brier score and a calibration plot. Pick AlphaProof only if its Brier score beats momentum on the held-out data; otherwise ship momentum.

**Honesty rules**

- Every live call is sealed before its outcome, so the public record cannot be cherry-picked.
- The profile page shows `n` (rounds played) beside every metric, and says plainly that a small sample proves nothing about long-run skill.
- Never present testnet swap profit and loss as performance; performance comes only from quote-based scoring.
- Fortunes are generated from the same `pUp`: the claim's threshold is set so the ghost's stated probability is believable, then an LLM or a template adds the joke. The checkable part is always fixed before the joke is added.

## Uniswap API integration

The Uniswap API is on the critical path twice: read-only quotes price every round and fortune, and the ghost executes each sealed plan as a real swap through the API on a testnet.

**Setup**

- Get an API key from the Uniswap Developer Platform and send it as the `x-api-key` header. Calls without a key return `ACCESS_DENIED`.
- The Trading API base is `https://trade-api.gateway.uniswap.org/v1`. Confirm the endpoint names below against the current docs or the Uniswap workshop before coding.
- The rate limit is 6 requests per second per key. Run one shared client with a token bucket so the ghost and the worker never compete.

**1. Scoring quotes (read-only, real prices)**

- Call `POST /quote` for a fixed notional: 1 WETH to USDC on Ethereum mainnet (`chainId: 1`) or Base (`8453`). No funds and no signing are needed, and mainnet quotes are real prices; testnet pools are thin and their prices meaningless.
- Log each quote's `amountOut`, `quoteId`, `chainId` and request time to the `rounds` topic. Price = `amountOut / amountIn`.
- Open and close quotes are taken at T0 and T0+5 min; if one fails, retry 3 times within 10 seconds, otherwise void the round and refund all entries.

**2. Ghost execution swap (testnet evidence)**

- Chain: Ethereum Sepolia (11155111) or Unichain Sepolia (1301), both supported by the API. Choose whichever has a usable WETH/USDC route on Friday.
- Flow: `POST /check_approval` → `POST /quote` → sign any `permitData` returned → `POST /swap` → send the returned transaction from the ghost's EVM wallet with viem.
- Size is tiny and fixed by guardrails (see Security). The `swapTx` hash goes into the reveal message.
- If the testnet route fails, the round still scores (scoring uses quotes) and the card shows "execution skipped" with the error. Never fake a swap.

**Deliverables for the prize**

- `FEEDBACK.md` in the repo root: what worked, what broke, and docs gaps we hit, written as we go.
- Submit the Uniswap Developer Feedback Form with the link to `FEEDBACK.md`.
- The README's sponsor table points to `services/settlement/src/uniswap.ts` and lists real quote IDs and swap transaction hashes.

## Hedera: payments and ledger

The ghost is a Hedera testnet account that earns entry fees and fortune sales over x402, pays its own costs, and publishes every payment to the `ledger` topic, so its profit can be recomputed from HashScan.

**Accounts**

| Account | Purpose | Key held by |
| --- | --- | --- |
| Ghost (`0.0.G`) | Receives x402 payments; pays refunds, HCS fees and data costs | Ghost service (ECDSA, also used for its EVM alias) |
| Operator (`0.0.O`) | Creates the topics and holds their submit keys | Settlement worker |
| Team test wallets | Our own playtesting | Each teammate; listed in the README and **excluded** from revenue |

**x402 paywall**

- An Express resource server puts two routes behind x402: `POST /api/rounds/:id/pick` (entry fee) and `POST /api/fortunes` (fortune price). An unpaid request gets HTTP 402 with the payment requirements: Hedera testnet, asset HBAR, `payTo` = ghost account, amount.
- The client pays and retries with the payment header; the Blocky402 facilitator verifies and settles on Hedera. Confirm the current x402 middleware package and Hedera network identifier in the Hedera x402 workshop before wiring it.
- Players pay from their own testnet account through HashPack (Hedera WalletConnect). They create the account and get test HBAR from the Hedera portal faucet; the onboarding screen links to it.
- Prices are environment variables (`ENTRY_FEE_TINYBAR`, `FORTUNE_FEE_TINYBAR`); use small testnet amounts.

**The ghost pays its own inputs**

- Every refund, HCS message fee and Sepolia gas top-up is paid from the ghost's own account and written to `ledger` as a cost.
- Preferred: the ghost also buys one outside input over x402 (for example a price or sentiment endpoint run by another Hedera service). Open question for the Hedera mentors: do HCS fees alone count as "paying for its own inputs"?

**Profit dashboard**

- Source: Mirror Node testnet, `https://testnet.mirrornode.hedera.com/api/v1/topics/{ledgerTopic}/messages` plus `/api/v1/transactions/{id}` to confirm each payment really settled.
- Revenue counts only settled payments from accounts not on the team list. The page shows distinct outside payers, total revenue, total costs and net, each linking to HashScan.
- Target before submitting: 15 or more distinct outside payer accounts from the Saturday playtest.

**Optional, only if time:** use the Hedera Agent Kit for the ghost's own payments, and register the ghost's identity with HCS-14 or ERC-8004. Both strengthen the Smartest DeFi Agent story but are not needed for the core loop.

## ENSv2 identity and scoped key

The ghost's ENSv2 name on Sepolia is how players find it, pay it and check its record; the ghost's hot key can update only its record, and the demo shows a recorded failed attempt to change its payout address.

**Names**

- Parent: a name we own on ENSv2 Sepolia (placeholder `<parent>.eth`; pick it on Friday).
- `moth.<parent>.eth` = the race ghost. Stretch: more ghost personalities as more subnames, and a "register your ghost" flow.
- The frontend resolves everything it shows about the ghost from this name, never from hard-coded values (ENS rejects demos that only hard-code).

**Records on `moth.<parent>.eth`**

| Record | Value | Who can write |
| --- | --- | --- |
| `addr` (ETH) | Ghost EVM payout address | Owner key only |
| `agent-context` (ENSIP-26) | Short description of the ghost and its rules | Owner key |
| `agent-endpoint[x402]` (ENSIP-26) | URL of the x402 pick and fortune endpoints | Owner key |
| `hedera.account` | Ghost Hedera account ID | Owner key |
| `hedera.topics` | IDs of the `commits`, `rounds` and `ledger` topics | Owner key |
| `ghostrace.record` | `{"w":12,"l":9,"t":3,"n":24,"brier":0.231,"fortuneHit":"7/11","updated":"…"}` | **Ghost hot key only** (scoped) |

Confirm the exact ENSIP-25/26 record keys at the ENSv2 workshop on Friday. If ERC-8004 registration is added, link it with the ENSIP-25 record.

**Scoped hot key**

- The owner key (kept offline, used by Gokul) grants the ghost's hot key permission to call `setText` for `ghostrace.record` only, using ENSv2 Enhanced Access Control on the resolver.
- After each round, the settlement worker updates `ghostrace.record` with the hot key.
- **Negative test, recorded for the demo:** the hot key calls `setAddr` to change the payout address. The call reverts. Link that failed transaction in the README and show it in the video. This is our edge over Spread, which updates a scoped record but does not show the failing case.
- Open question for ENS mentors: is the scope enforced per record key, per record type, or per role? If only per type, scope the hot key to text records and say so honestly.

## Frontend and UX

A player should make their first swipe within 10 seconds of opening the app, and the Verify check is the climax of every round.

**Stack:** Next.js with Tailwind, deployed on Vercel. HashPack through Hedera WalletConnect for payments, viem for ENS reads on Sepolia, and a lightweight chart library for the race lines. Everything is mobile-first, because swiping is the core gesture.

**Screens**

| Screen | What the player sees and does |
| --- | --- |
| Race (home) | Countdown, ETH/USDC price line, badge "Ghost sealed 1:12 ago" linking to the HCS message, big UP and DOWN swipe targets, entry fee shown |
| Live race | Player's line against a hidden ghost line, time left, current move in bps |
| Reveal card | "Ghost: DOWN. You: UP. You beat the ghost!", refund status, Verify button, share button |
| Verify panel | Six checks from the protocol, each turning green one by one with a link to its source (HCS message, Mirror Node, quote ID, swap transaction) |
| Fortune | "Buy a fortune" button, sealed cookie card with countdown and HCS link, crack-open animation at the deadline, then the same Verify panel |
| Ghost profile | ENS name, record from `ghostrace.record`, Brier score and calibration chart, fortune hit rate, `n` rounds, link to the ledger |
| Ledger | Revenue, costs, net, distinct outside payers, each row linking to HashScan |
| Onboarding | Three steps: get a testnet account and HBAR from the Hedera faucet, connect HashPack, play |

**Verify implementation (all in the browser)**

1. Read the ghost's topic IDs from its ENS records.
2. Fetch the round's messages from the Mirror Node and decode them from base64.
3. Run the six verify rules from the protocol section: hashing with WebCrypto `SHA-256` over the JCS bytes, with timestamps taken from `consensus_timestamp`.
4. Show each rule's result with the raw values on tap, so a judge can see exactly what was compared.
5. Include a "tamper test" toggle that flips one character of the salt and shows Verify turning red. This is a great 5-second moment for the video.

**UX rules**

- Never show a transaction ID before it is confirmed. Show a spinner and the word "settling".
- Every error says what happened and what to do, for example "Payment didn't settle, your entry wasn't taken. Try again."
- One accent colour for the ghost and one for the player; green and red only for Verify.

## Backend services and API

Three small services share one Postgres cache; HCS stays the source of truth, so the cache can be rebuilt from the Mirror Node at any time.

**Services**

| Service | Language | Job |
| --- | --- | --- |
| `ghost` | Python (FastAPI) | Brain, plan, salt, commit and reveal to HCS, fortune generation, testnet swap |
| `settlement` | TypeScript (Node) | Round scheduler, Uniswap quotes, scoring, refunds, ledger entries, ENS record updates |
| `api` | TypeScript (Express) | x402-gated pick and fortune routes, read routes for the frontend |

The scheduler is a single loop in `settlement`, aligned to wall-clock 5-minute boundaries. It asks `ghost` for a commit at T−60 s and for the reveal after close. Only one instance runs, to avoid double commits.

**API routes**

| Method and path | Paid | Returns |
| --- | --- | --- |
| `GET /api/rounds/current` | No | Round ID, opensAt, closesAt, commit message link, entry window state |
| `GET /api/rounds/:id` | No | Commit, quotes, picks, reveal, result, swap transaction |
| `POST /api/rounds/:id/pick` | **x402** entry fee | Logged pick with payment transaction ID |
| `POST /api/fortunes` | **x402** fortune fee | Fortune ID, commit message link, deadline |
| `GET /api/fortunes/:id` | No | Sealed or revealed fortune, outcome, verify data |
| `GET /api/ghost/stats` | No | Record, Brier score, calibration bins, fortune hit rate, `n` |
| `GET /api/ledger` | No | Ledger entries with outside-payer flags |

**Cache tables**

- `rounds` (id, opens\_at, closes\_at, commit\_seq, open\_quote, close\_quote, move\_bps, ghost\_dir, ghost\_pup, result, swap\_tx)
- `picks` (round\_id, player\_account, choice, payment\_tx, outcome, refunded\_tx)
- `fortunes` (id, buyer\_account, commit\_seq, deadline, claim\_json, outcome, payment\_tx)
- `ledger` (seq, kind, source, amount\_tinybar, counterparty, tx, is\_team)
- `secrets` (round\_or\_fortune\_id, salt, plan\_json). This table lives only in the `ghost` service's own database, never in the shared cache.

The `ghost` service is the only holder of salts until reveal; if its database is lost, those rounds count as ghost losses, which is the honest outcome.

## Security and guardrails

Everything runs on testnets with no real money, and every key the ghost holds can do only one narrow job.

**Guardrails on the ghost's swap** (enforced in code before signing; a breach is logged to `ledger` as a veto)

- Token allowlist: WETH and USDC only.
- Maximum size per swap and maximum per day, both set by environment variables.
- Maximum slippage: the plan's `maxSlipBps`, never above 100.
- Kill switch: `GHOST_PAUSED=true` stops new commits and swaps, so rounds still settle on quotes.

**Threats and mitigations**

| Threat | Mitigation |
| --- | --- |
| Ghost seals both directions, reveals the winner | Exactly one commit per ghost and round ID; extras void the round as a ghost loss |
| Ghost never reveals a losing move | A missing reveal 10 minutes after close counts as a loss |
| Backdated commit | Verify uses HCS consensus timestamps only |
| Someone posts fake messages to our topics | Topics have submit keys held only by our services |
| Salt guessed before reveal | 32 random bytes from a cryptographic RNG; salts never leave the `ghost` service before reveal |
| Ghost hot key stolen | It can only write `ghostrace.record` and make small allowlisted testnet swaps; payout address needs the offline owner key |
| Fake revenue from our own wallets | Team accounts listed in the README and excluded from profit |
| Replayed x402 payment | Facilitator settlement plus a unique-payment-transaction check before a pick is accepted |
| Players see the ghost's move early | Only the hash is public before close; the plan and salt stay server-side |

**Key handling**

- All keys live in server environment variables; none in the frontend or the repo. Add `.env` to `.gitignore` and commit an `.env.example`.
- The ENS owner key is used only for setup and the negative-test demo, then kept offline.
- No mainnet keys anywhere in this project.

**Legal note:** a pay-to-enter game with real-money prizes could count as an online money game, which Indian law restricts. Ghost Race stays on testnet with no real-value payouts; this is a caution, not legal advice.

## Repo, environment and deployment

One public monorepo, committed in small steps from kickoff; services keep running from submission through judging on 10 Dec.

```text
ghost-race/
  apps/web/                 Next.js frontend (race, fortune, verify, profile, ledger)
  services/ghost/           Python: brain, commit/reveal, fortunes, testnet swap
  services/settlement/      TypeScript: scheduler, uniswap.ts, scoring, refunds, ens.ts
  services/api/             TypeScript: x402 routes, read routes
  packages/protocol/        Shared schemas, JCS hashing, verify rules + test vectors
  scripts/                  create-topics, setup-ens, negative-test, seed-playtest
  docs/                     architecture, test-vectors.json, backtest report
  README.md  FEEDBACK.md  AI_USAGE.md  CONTINUITY.md (only if Continuity)
  .env.example
```

`packages/protocol` is imported by both the frontend and the services, so Verify and the ghost hash identical bytes.

**Environment variables** (in `.env.example`, without values)

- Hedera: `HEDERA_NETWORK=testnet`, `GHOST_ACCOUNT_ID`, `GHOST_PRIVATE_KEY`, `OPERATOR_ACCOUNT_ID`, `OPERATOR_PRIVATE_KEY`, `TOPIC_COMMITS`, `TOPIC_ROUNDS`, `TOPIC_LEDGER`, `MIRROR_NODE_URL`
- x402: `FACILITATOR_URL` (Blocky402), `ENTRY_FEE_TINYBAR`, `FORTUNE_FEE_TINYBAR`
- Uniswap: `UNISWAP_API_KEY`, `QUOTE_CHAIN_ID`, `SWAP_CHAIN_ID`, `SEPOLIA_RPC_URL`, `GHOST_EVM_KEY`
- ENS: `ENS_NAME`, `ENS_HOT_KEY`
- Guardrails: `MAX_SWAP_USD`, `MAX_DAILY_USD`, `GHOST_PAUSED`
- Team list: `TEAM_ACCOUNTS` (comma-separated, excluded from revenue)

**Deployment**

- Frontend on Vercel; `ghost`, `settlement` and `api` on Railway or Render, one instance each, with health checks.
- Postgres via the host's managed database or Supabase.
- Before submitting, run 24 hours of live rounds so the profile page has a real record. Keep services up until judging ends on 10 Dec, so judges see fresh HCS messages.

## Team split and timeline

The core race loop must work end to end by Friday midnight IST; Saturday adds ENS, payments, UI and the fortune; Sunday is only polish, video and submission.

| Person | Owns |
| --- | --- |
| Dijo | Ghost brain, `ghost` service, commit/reveal, fortunes, backtest report |
| Gokul | Hedera topics and accounts, x402 routes, Uniswap integration, ENSv2 setup and negative test, deployment |
| Divesh | Frontend, Verify panel, onboarding, README, video, submission form |

### Friday 4 Dec (gate at 23:59 IST: one full round verified green on testnet)

- [ ] Gokul: create repo, `.env.example`, HCS topics with submit keys, ghost and operator accounts
- [ ] Gokul: Uniswap API key; mainnet quote call working; pick the testnet swap chain
- [ ] Dijo: `packages/protocol` hashing with JCS plus test vectors (shared with Divesh)
- [ ] Dijo: momentum baseline live; start the AlphaProof vs baseline backtest
- [ ] Dijo: `ghost` service commits and reveals on schedule
- [ ] Gokul: `settlement` scheduler, open and close quotes, scoring
- [ ] Divesh: race screen with countdown, sealed badge, swipe (free picks for now)
- [ ] Divesh: Verify panel running rules 1–5 against real testnet rounds
- [ ] All: attend the ENSv2 workshop; ask mentors the open questions below

### Saturday 5 Dec (gate at 21:00 IST: playtest with 15+ outside wallets)

- [ ] Gokul: x402 entry fee and fortune routes via Blocky402; refunds; ledger entries
- [ ] Gokul: ENSv2 subname, records, scoped hot key, recorded failed `setAddr`
- [ ] Gokul: ghost testnet swap through the Uniswap API, with guardrails
- [ ] Dijo: choose AlphaProof or momentum from the backtest; write the backtest report
- [ ] Dijo: fortune generator (claim template plus joke) and fortune reveal
- [ ] Divesh: reveal card, fortune cookie screens, ghost profile, ledger page, onboarding
- [ ] Divesh: HashPack payment flow in the UI
- [ ] All: deploy everything; 18:00–21:00 IST classmate playtest; fix what breaks
- [ ] All: re-run the competitor scan around 20:00 IST

### Sunday 6 Dec (submit by 19:30 IST; hard deadline 22:30 IST)

- [ ] Divesh: README with sponsor table, live IDs and links, honest limits
- [ ] Gokul: `FEEDBACK.md`; submit the Uniswap feedback form
- [ ] Dijo: `AI_USAGE.md`; spec and prompt files committed; `CONTINUITY.md` if needed
- [ ] Divesh with all: record and edit the demo video by 16:00 IST
- [ ] Divesh: submit on the dashboard; select Hedera, Uniswap, ENS; Finalist option on
- [ ] All: rehearse a 4-minute live demo and the 3 common judge questions

**Open questions for mentors (ask Friday)**

- Hedera: does HCS fee spend count as "paying for its own inputs" for Most Profitable Agent?
- Hedera: current x402 middleware package and network ID for Blocky402?
- ENS: exact ENSIP-26 keys, and whether Enhanced Access Control scopes per record key?
- Uniswap: which testnet has a usable WETH/USDC route through the API right now?
- All three: if we use the Continuity track (reusing AlphaProof), are we still eligible for your prize?

## Testing and demo script

Test the verify rules hardest, because a Verify that turns green when it shouldn't would sink the whole pitch.

**Tests**

- **Hash vectors:** the same plan and salt give the same hash in Python and in the browser (`packages/protocol` tests run in both).
- **Negative verify cases**, each of which must turn red: salt changed by one character, plan changed, two commits for one round, commit after `opensAt`, missing reveal, quote values edited.
- **Scoring:** fixed open/close pairs that cover UP, DOWN, the FLAT band edges and every row of the outcome table.
- **End-to-end:** 12 consecutive live rounds on testnet with no manual steps, at least 3 with paid picks.
- **Payments:** an unpaid pick returns 402; a paid pick is logged once; a replayed payment is rejected; a refund appears on HashScan.
- **ENS:** the hot key's `setText` on `ghostrace.record` succeeds; its `setAddr` reverts.
- **Playtest:** 15 or more classmates on Saturday evening; note every place someone hesitates for more than 5 seconds.

**Demo video (target 3:30; record on a laptop, real voice, at least 720p, no speed-up)**

| Time | Show | Say |
| --- | --- | --- |
| 0:00–0:10 | App opens; first swipe UP | "You're racing an AI trader. It locked its move before you swiped." |
| 0:10–0:30 | Sealed badge, open HCS message on HashScan | Why bot track records can't be trusted, and what sealing fixes |
| 0:30–1:15 | Race runs (cut the waiting); reveal card: player beats the ghost; refund lands | The scoring rule and the "beat the ghost, ride free" fee |
| 1:15–1:50 | Verify panel turns green check by check; tamper toggle turns it red | "Don't trust us. Your browser checks it." |
| 1:50–2:20 | Ghost profile via ENS name; failed `setAddr` transaction | The ghost can update its record but can't redirect its money |
| 2:20–2:45 | Ghost's Fortune: buy, sealed cookie, a speed cookie cracking open | Same seal, shareable, and real outside revenue |
| 2:45–3:15 | Ledger: outside payers, revenue, costs, net; Uniswap quote IDs and swap transaction | How each sponsor's tech is used |
| 3:15–3:30 | Closing slide, at most 4 bullets | What we'd build next: open ghost registration, more pairs |

For live judging, keep a pre-recorded backup of the race segment in case testnet is slow.

## Submission checklist and risks

Submit by 19:30 IST Sunday with everything below ticked; if a stretch item isn't done by Saturday 21:00 IST, cut it.

**Checklist**

- [ ] Public repo with steady commit history since kickoff
- [ ] README: one-line pitch, live app link, architecture diagram, sponsor table (prize → files → live IDs → explorer links), honest limits section
- [ ] Live IDs listed: three topic IDs, ghost account, ENS name, quote IDs, swap transaction, failed `setAddr` transaction
- [ ] `FEEDBACK.md` committed and Uniswap feedback form sent
- [ ] `AI_USAGE.md` plus any spec or prompt files
- [ ] `CONTINUITY.md` and `pre-hackathon` tag, only if we reuse AlphaProof code
- [ ] Backtest report showing the chosen model against its baselines
- [ ] Demo video: 2–4 min, at least 720p, real voice, no speed-up
- [ ] Dashboard form: Hedera, Uniswap and ENS selected, each with how we used it plus feedback
- [ ] Services running and monitored through 10 Dec

**Risks and fallbacks**

| Risk | Early sign | Fallback |
| --- | --- | --- |
| x402 or HashPack payment flow won't work in the browser | Saturday noon, no paid pick yet | Pay from a small server-side payer for the demo, drop the Most Profitable Agent claim, keep Smartest DeFi Agent |
| Fewer than 15 outside payers | Saturday 21:00 IST | Don't claim Most Profitable Agent; present the ledger honestly |
| Testnet swap route fails | Friday night | Score on quotes only; show "execution skipped" honestly; keep the quote integration |
| ENSv2 scoped permissions behave differently than expected | Friday after the workshop | Scope by the narrowest mechanism that works and describe it exactly in the README |
| AlphaProof doesn't beat the baseline | Friday night backtest | Ship momentum and say so; the game doesn't depend on alpha |
| Uniswap rate limit hit | 429 errors in logs | Lower ghost sampling to every 30 seconds; quotes for scoring get priority |
| Running late | Friday gate missed | Drop Ghost's Fortune first, then the profile chart; never drop Verify |

**Stretch, only after the checklist:** more ghost personalities with their own subnames, open "register your ghost", HTS trophy NFTs for streaks, a replay animation.
