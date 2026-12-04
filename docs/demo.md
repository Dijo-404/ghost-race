# Demo script and recording plan

Target: one take, 2:30 to 3:30 (150 to 210 s), recorded in one sitting from the live app on testnet. Source: [spec "Testing and demo script"](spec.md#testing-and-demo-script). Routes come from the [web screen map](../apps/web/README.md#screen-map).

Placeholders: `<roundId>` is the round the live take runs on, `<fortuneId>` is the speed cookie bought before the take (see the recording checklist), so it has already cracked when segment 6 is shot.

## Running time

| # | Time | Length | Screen or URL | Action | Voice line | Fallback if the live step fails |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 0:00–0:10 | 10 s | `/` | Open the app, swipe UP on the race card | "You're racing an AI trader. It locked its move before you swiped." | Start on the pre-recorded race segment (see Backup plan) |
| 2 | 0:10–0:30 | 20 s | `/` then HashScan tab | Tap the "Ghost sealed" badge, show the open commit message on HashScan | "Bot track records can't be trusted. Sealing fixes that: the move is on the public ledger before the round opens." | Show the commit message from the backup recording |
| 3 | 0:30–1:15 | 45 s | `/live`, then `/reveal/<roundId>` | Cut the waiting. Show the race line, then the reveal card "You beat the ghost!" and the refund status | "The ghost is right or wrong, and we say which. If you beat it, your entry fee comes back." | Play the backup race segment for this beat |
| 4 | 1:15–1:50 | 35 s | `/verify/<roundId>` | Show checks turning green one by one, then flip the tamper toggle so the salt changes and a check turns red | "Don't trust us. Your browser checks it." | Show the Verify panel from the backup recording, toggle live if it works |
| 5 | 1:50–2:20 | 30 s | `/ghost` then Sepolia Etherscan tab | Show the ENS name and its record, then the failed `setAddr` transaction on Sepolia Etherscan | "The ghost can update its record, but it can't redirect its money." | Show the failed transaction on Sepolia Etherscan from a saved screenshot |
| 6 | 2:20–2:45 | 25 s | `/fortune/<fortuneId>` | Open the speed cookie bought before the take, now cracked open. Show its reveal and HCS link. Horizon label "speed, 10 min" on screen | "Same seal, but a faster bet, and you can share the result." | Show the cracked cookie from the backup recording |
| 7 | 2:45–3:15 | 30 s | `/ledger`, then `/verify/<roundId>` | On `/ledger`, show revenue, costs, net and distinct outside payers. On `/verify/<roundId>`, open rule 6 to show the Uniswap quote ID and the swap transaction | "Each sponsor's tech does one job here: Hedera seals and logs, Uniswap prices, ENS names the ghost." | Show rule 6 with reason `swap_skipped` and its `swapError`, saying "execution skipped" |
| 8 | 3:15–3:30 | 15 s | Closing slide (no app route) | At most 4 bullets: open ghost registration, more pairs | "Next: anyone can register a ghost, and we add more pairs." | Hold the last frame |

**Total: 210 s (3:30) on paper, which is the upper limit.** Aim for a take near 200 s so the export stays under 210 s after any dead air is trimmed. Segment lengths add to 210 s: 10 + 20 + 45 + 35 + 30 + 25 + 30 + 15.

## Shot list notes

- Segment 3: the reveal must land inside the recording. Rounds open at 5-minute wall-clock boundaries, so start the take so that the close and reveal fall before the segment 3 cut ends.
- Segment 6: the speed cookie has a 10-minute horizon, so it is bought before the take and is already cracked when the shot is made. The horizon label stays on screen for the whole cookie shot.
- Segment 5: show the Sepolia Etherscan page for the failed `setAddr` transaction, not a live retry. The ENSv2 name and resolver are on Sepolia, so HashScan does not show this transaction.
- Do not show any transaction ID before it is confirmed. Show "settling" until then.

## Recording checklist

- [ ] Laptop, not phone.
- [ ] 1080p preferred, 720p minimum.
- [ ] Headset microphone and real voice.
- [ ] No speed-up. Cuts only where marked in the shot list.
- [ ] Testnet account and HBAR funded before the take. Onboarding is at `/onboarding`.
- [ ] Speed cookie bought at least 12 minutes before the take starts. Its ID is `<fortuneId>`, and its reveal has landed before segment 6.
- [ ] Browser zoom 100%.
- [ ] Notifications off.
- [ ] MP4 export.
- [ ] Check the export with: `ffprobe -v error -show_entries format=duration:stream=height -of default=nw=1 <file>`. It must show a duration of 150 to 210 seconds and a height of at least 720.

## Judge questions

1. **Can the ghost pick after seeing the price?** No. The ghost seals `commitment = sha256(plan + salt)` on HCS at T−60 s, before the round opens. The plan and salt stay hidden until the reveal. Verify rules 1 and 2 check that there is exactly one commit and that its consensus timestamp is before `opensAt` ([spec, Commit-reveal protocol](spec.md#commit-reveal-protocol), rules 1 and 2; [Game design, Ghost Race round loop](spec.md#game-design), step 1).
2. **Is the profit real?** Scoring uses two logged Uniswap quotes on mainnet prices, not testnet swap P&L. The profile shows `n` (rounds played) next to every metric, and a small sample proves nothing about long-run skill. Testnet swap profit and loss is never shown as performance ([spec, Uniswap API integration](spec.md#uniswap-api-integration), section 1; [Ghost brain, Honesty rules](spec.md#ghost-brain)).
3. **Why trust the browser?** Verify reads the commits and quotes from the Mirror Node, not from our server. It recomputes the hash with WebCrypto and shows the raw values on tap. The tamper toggle changes one character of the salt and turns the check red, and rule 3 is the one that fails. The failed `setAddr` shows the ghost cannot redirect its money, because its hot key is scoped to `ghostrace.record` only ([spec, Commit-reveal protocol](spec.md#commit-reveal-protocol), rule 3; [spec, ENSv2 identity and scoped key](spec.md#ensv2-identity-and-scoped-key), negative test; [Frontend and UX, Verify implementation](spec.md#frontend-and-ux)).

## Backup plan

- **Pre-recorded race segment:** `backup/race-<roundId>.mp4`, in the recording folder outside this repo. Do not commit video to git.
- **Round ID:** `<roundId>`, written on the first frame of the file and in the recording notes.
- **Play it when:** testnet is slow, a round does not reveal in time for segment 3, or the payment step does not settle before the entry window closes. Play it in place of segment 3 and say so on screen with the label "recorded earlier".
- **Also keep:** a screenshot of the failed `setAddr` transaction on Sepolia Etherscan, and a screenshot of the Verify panel with all six checks green.
