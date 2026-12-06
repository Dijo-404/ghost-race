# Classmate playtest plan

Saturday 5 Dec, 18:00 to 21:00 IST. Goal: 15 or more outside wallets pay for one round each on Hedera testnet, and the team records where players hesitate or fail. The gate is 21:00 IST.

Testnet only. No real money is taken, sent or refunded.

## Roles

- **Facilitator:** one team member. Reads the script, watches the screen, fills the log. Never touches a wallet, seed phrase, private key or payment.
- **Note taker:** a second team member. Times hesitations and copies error codes into the log. Copies quotes into the private notes, never into the log.
- **Player:** a classmate with their own wallet. Gives consent before anything is logged.

## Before the session

- Confirm `/onboarding`, `/app` and `/reveal/[id]` load on a phone. Confirm `/verify/[id]` loads after one round.
- Keep the [Hedera testnet faucet](https://portal.hedera.com/faucet) open for players who need HBAR before pairing. The setup page also links to it after HashPack connects.
- Confirm `TEAM_ACCOUNTS` in the live config lists every team test wallet.
- Open the private notes file and the log table (see below). Do not open the public repo for notes.

## Onboarding script

Read this to each player, word for word. Facilitator reads the bold lines aloud.

0. **"Can we note your steps, timings and your testnet account ID? We don't take names or contact details. Yes or no?"** Ask this first. Record yes or no in the private notes. On no, log nothing for this player and move on. Start the timer only after a yes.
1. **"This is a testnet demo. It uses test HBAR with no value. Nothing you do here costs real money."**
2. **"Step one: get a testnet account and free test HBAR from the Hedera faucet. Create the account in your own wallet app. I'll show you the faucet link. You can also open it in Ghost Race after connecting HashPack. I won't ask for your key or your seed phrase, and I won't touch your wallet."**
3. **"Step two: connect HashPack. Tap Connect on the onboarding screen and approve the connection in HashPack. Only you approve anything in your wallet."**
4. **"Step three: play one round. Swipe UP or DOWN. Your entry fee is the small test amount shown on screen, paid from your wallet. Make your pick early: the entry window is 60 seconds. Confirm the payment in HashPack yourself."**
5. **"If the app says 'Payment didn't settle', don't retry on your own. The payment may still have left your wallet, and network fees can be charged even when a pick fails. Check your HashPack history yourself and tell me what you see. I'll note it, and we decide together what to do next."**
6. **"If the app says the entry window closed after you paid, tell me straight away. Don't pay again."**
7. **"You can stop at any time. Tell me if you want your notes removed and I will remove them."**

Spoken steps one to three (list items 2 to 4) are the onboarding. Spoken step three includes the first paid pick. Stop there: the reveal, Verify and ledger are for the team to show after the round.

### Session rules

- Time limit: 10 minutes per player, from the first onboarding step to the outcome. At 10 minutes, record "abandoned" and move on.
- A payment that does not settle is recorded as `PAYMENT_NOT_SETTLED`, outcome "not paid". If the player sent a payment, record its tx ID in the log. The player may start a new pick only after checking HashPack history and saying they want to try again. Each attempt is a new log row.
- The app's message for a failed payment ends with "Try again." (`apps/web/lib/pay.ts`), which the script does not allow. If a player asks, repeat the rule above: check HashPack history first.
- `PAYMENT_REPLAYED` means the same payment was reused. Stop that player, record it, and do not send another payment from the facilitator side.
- `ENTRY_CLOSED` means the entry window closed. Wait for the next round; do not extend the window. If HashPack shows a payment that went out before the window closed, record its tx ID, outcome "not paid", and flag it to the team lead before the player tries again.
- `GHOST_PAUSED` or `UPSTREAM_UNAVAILABLE`: record it, tell the player to try in a few minutes, and tell the team lead.

## What to observe

- **Seconds to first swipe.** Goal: 10 seconds or less from opening the app. Time it from page load, after consent. Record it in the First swipe column of the session's first row.
- **Hesitation.** Each step where the player pauses for more than 5 seconds. Record the step name and the actual seconds, not yes or no.
- **Error codes shown.** Copy the code from the screen: `ENTRY_CLOSED`, `PAYMENT_NOT_SETTLED`, `PAYMENT_REPLAYED`, `GHOST_PAUSED`, `UPSTREAM_UNAVAILABLE`, or any other code.
- **Words of confusion.** Quote what the player says, word for word, in the private notes under the session number.
- **Whether a paid pick finished.** Outcome `paid` if the pick was accepted and the round was recorded. Otherwise record where it stopped.

## Log template

One table, kept in the team's private store, never in git. Rules:

- Consent comes first. Write yes or no for each session in the private notes before its first row. On no, write no rows for that session.
- One row per step where the player paused for more than 5 seconds. Repeat the session number on every row for that session.
- A session with no pause gets one row, with the last step reached and Hesitation left empty.
- Each new attempt is a new row with the same session number.
- First swipe is filled on the session's first row only. Leave it empty on the other rows.
- Payment tx ID is filled whenever a payment was sent, paid or not, so an unsettled payment can be reconciled on HashScan. Payer account ID is filled only when the player paid.

| Session | Start time (IST) | Device | Wallet type | Step | Hesitation (s) | First swipe (s) | Error code | Outcome | Payer account ID | Payment tx ID |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 18:05 | iOS Safari | HashPack | 3 pick | 7 | 12 | none | paid | 0.0.123456 | 0.0.123456@1764929110.000000000 |

- **Outcome** is one of `paid`, `not paid`, `abandoned`. Add ` (team)` for a team test wallet, for example `paid (team)`. Dry-run rows are marked `dry run` in this column.
- **Step** is one of `1 faucet`, `2 connect HashPack`, `3 pick`, or a screen name if the player went elsewhere.
- Team test wallets (from `TEAM_ACCOUNTS`) are marked `(team)` and excluded from the 15-payer count.

## Data handling

**Public record.** Only aggregate counts (sessions, paid, not paid, abandoned, median seconds to first swipe) and testnet account IDs go into git. Testnet account IDs are already public on the ledger.

**Not collected.** We do not collect:

- names
- emails
- phone numbers
- photos
- IP addresses

Do not write any of these in the log, notes or screenshots. If a player types one into the app, note only that it happened, not the value.

**Private notes.** Raw notes, quotes and the log stay in the team's private store, never in git, never in a public channel.

**Consent and removal.** The facilitator gets consent before logging anything. A player can ask to be removed from the notes at any time; delete their rows from the private store and record only "removed" in the aggregate.

## Dry run

Target: two team members follow this script on `/onboarding` once the onboarding issue (#49) is live, and write at least two log rows.

The December 6 screen walkthrough confirmed that setup leads to HashPack, then checks funds and opens the pick on `/app`. The faucet appears after pairing, so the facilitator opens it before pairing. An automated check generated pairing links from desktop sign-in and phone-sized onboarding. It also checked the dashboard, Live race, Reveal, and Verify on the hosted app.

Two team sessions with funded HashPack wallets still need to be logged.

1. Each teammate starts at [hosted onboarding](https://ghost-race-psi.vercel.app/onboarding), follows the script, and approves pairing and payment in their own testnet wallet.
2. With consent, record each session’s actual timings and outcome in the team’s private log. Mark the rows as `dry run (team)`.
3. For a paid pick, record the `paymentTx` returned by `POST /api/rounds/:id/pick`. One teammate’s successful browser payment also satisfies the live receipt check in [#48](https://github.com/Dijo-404/ghost-race/issues/48).

## After the session

- Count the outside paid rows. Team rows do not count.
- Record the error codes and hesitation seconds that occurred more than once.
- Write the aggregate counts in the team's summary, not the raw log.
