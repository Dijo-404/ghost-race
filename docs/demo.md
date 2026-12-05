# Demo script

Three minutes, one take, from the live app on Hedera testnet. Routes come from the screen list in [apps/web/README.md](../apps/web/README.md#screen-map).

Status of the live pieces, as of 2026-12-04: the three HCS topics exist on testnet but had no messages yet, the ghost and operator accounts exist, and no swap, failed `setAddr` transaction or paid fortune has run. Anything marked **pending** must be recorded live first. Do not show a transaction ID or a HashScan page until it is confirmed. If a live step fails, play the backup for that beat and say "recorded earlier" on screen.

Placeholders: `<roundId>` is the round the take runs on, `<fortuneId>` is a speed cookie bought at least 12 minutes before the take.

## Script

| Time | Screen | Action | Say | If the live step fails |
| --- | --- | --- | --- | --- |
| 0:00–0:15 | `/` | Show the race card and the "Ghost sealed N ago" badge. Swipe UP. | "You are racing an AI trader. It locked its move before you swiped." | Start on the backup race clip |
| 0:15–0:30 | HashScan tab, `commits` topic (`0.0.11729595`) | Show the open `commit` message: a hash, no move. **Pending**: until a round has a commit, use the backup screenshot. | "Bot track records can't be trusted. The move is sealed on the public ledger before the round opens." | Show the saved screenshot |
| 0:30–1:00 | `/live`, then `/reveal/<roundId>` | Show the race line, then the reveal card: "You beat the ghost!" or "The ghost wins.", and the refund line ("Refund: settling" or "Refunded") | "The ghost is right or wrong, and we say which. If you beat it, your entry fee comes back." | Play the backup reveal clip |
| 1:00–1:30 | `/verify/<roundId>` | Show the six rules turning green, then tap the tamper control. The copy shows "Tampered copy: salt changed", and rule `commitment_matches` turns red. | "Don't trust us. Your browser checks it, and this copy has one changed character in the salt." | Show the Verify panel from the backup |
| 1:30–1:50 | `/ledger`, then `/ghost` | On `/ledger`, show Revenue, Costs, Net and the distinct outside payer count. On `/ghost`, show the ENS name. **Pending**: the failed `setAddr` transaction on Sepolia Etherscan. | "Each sponsor's tech does one job here: Hedera seals and logs, Uniswap prices, ENS names the ghost." | Show the ledger only; skip the Sepolia tab |
| 1:50–2:10 | `/fortune/<fortuneId>` | Open the speed cookie bought before the take. Show the headline, the deadline countdown and the plan line with its threshold. **Pending**: paid fortune purchase in the browser (see Honest limits). | "Same seal, a faster bet, and you can share the result." | Show the cracked cookie from the backup |
| 2:10–2:35 | `/verify/<roundId>` | Open rule 6, `swap_matches_plan`. If a swap ran, show its quote ID and transaction. If it did not, the rule reads "Swap skipped." with the reason. | "A skipped swap is shown as skipped. We do not hide it." | Show the rule 6 backup |
| 2:35–3:00 | Closing slide (no route) | Up to four bullets: testnet only; sample size shown on the ghost stats; verify runs in your browser; next, open ghost registration. | "Next: anyone can register a ghost, and we add more pairs." | Hold the last frame |

Segment lengths add to 180 s: 15 + 15 + 30 + 30 + 20 + 20 + 25 + 25.

## Verify, the tamper moment

Verify runs in the player's browser. It reads commits, reveal and quotes from the Mirror Node, recomputes the hash with WebCrypto, and checks six rules. The rule names are in `packages/protocol/src/verify.ts`:

1. `single_commit`
2. `commit_before_open`
3. `commitment_matches` (the hash of plan and salt equals the sealed commitment)
4. `reveal_after_close`
5. `quotes_match_result`
6. `swap_matches_plan`

The tamper control changes the first character of the salt (`apps/web/components/verify/tamper.ts`). Only that copy is checked; nothing is sent. Rule 3 fails because the hash no longer matches the sealed commitment, and the copy says so. Say it once and move on.

## Ledger page

`/ledger` reads `GET /api/ledger`. Revenue and costs are in tinybar. Gas for the Sepolia swap and `setAddr` is shown separately as `gasCostWei` and never added to tinybar. Team accounts from `TEAM_ACCOUNTS` are listed and excluded from revenue. The ghost stats on `/ghost` show their `n`; the ledger totals do not.

## Judge questions

1. **Can the ghost pick after seeing the price?** No. The ghost posts `sha256(plan + salt)` to the commits topic before the round opens. Verify rule 2 checks that the commit's consensus time is before `opensAt`. The plan and salt stay hidden until the reveal.
2. **Is the profit real?** Scoring uses two logged Uniswap quotes, not testnet swap profit or loss. Testnet swap P&L is never shown as performance. Sample sizes are small; the ghost stats show `n`. (spec "Uniswap API integration" and "Ghost brain" honesty rules.)
3. **Why trust the browser?** Verify reads Mirror Node data and recomputes the hash locally. The tamper control shows a failing check on purpose. The ghost's ENS hot key is meant to write `ghostrace.record` only; the `setAddr` refusal is **pending** a live run. (verify rule 3, commitment equals the revealed hash; spec "ENSv2 identity and scoped key" and "Frontend and UX".)

## Backup plan

- **Pre-recorded clips**: kept outside this repo in the recording folder. Do not commit video to git. File names use the round ID, for example `backup/race-<roundId>.mp4`.
- **Screenshots to keep**: the commits topic message on HashScan, the Verify panel with six green checks, the ledger page, and the failed `setAddr` transaction once it exists.
- **Play the backup when**: testnet is slow, a round does not reveal in time for the 0:30 segment, or the payment does not settle before the entry window closes.

## Recording checklist

- [ ] Laptop browser at 100% zoom, notifications off.
- [ ] Laptop, not phone. 1080p preferred, 720p minimum. Headset microphone and a real voice.
- [ ] No speed-up. Cuts only where marked. Export as MP4.
- [ ] The fortune segment shows its horizon label on screen ("speed, 10 min").
- [ ] Testnet account funded before the take. Onboarding is at `/onboarding`.
- [ ] Speed cookie bought at least 12 minutes before the take, and its reveal has landed.
- [ ] Take is 180 s; the export must be between 150 and 210 s.
- [ ] Check the export: `ffprobe -v error -show_entries format=duration:stream=height -of default=nw=1 <file>` shows a duration of 150 to 210 seconds and a height of at least 720.

## Honest limits to say out loud

- Testnet only. No real money changes hands.
- Small sample sizes. The ghost stats show `n`.
- Swaps run on Sepolia, whose pools are thin. A swap can fail or be skipped; the UI says so.
- With `X402_ENABLED=false`, pick and fortune routes accept entries with no payment and give them a `free-` payment ID. Settlement never writes those picks to HCS and books no ledger entry. Such picks are for playtesting only and do not appear on the public record.
- The browser paid flow signs the HashPack transfer with `hedera_signTransaction` and checks the payer signature and transfer locally (#48). It has not yet been run live against the Blocky402 facilitator; see [docs/x402.md](x402.md).
