# Classmate playtest plan

Saturday 5 Dec, 18:00 to 21:00 IST. Goal: 15 or more outside wallets pay for one round each on Hedera testnet, and the team records where players hesitate or fail. The gate is 21:00 IST.

Testnet only. No real money is taken, sent or refunded.

## Roles

- **Facilitator:** one team member. Reads the script, watches the screen, fills the log. Never touches a wallet, seed phrase, private key or payment.
- **Note taker:** a second team member. Times hesitations and copies error codes and quotes into the log.
- **Player:** a classmate with their own wallet. Gives consent before anything is logged.

## Before the session

- Confirm `/onboarding`, `/` and `/reveal/[id]` load on a phone. Confirm `/verify/[id]` loads after one round.
- Confirm `TEAM_ACCOUNTS` in the live config lists every team test wallet.
- Open the private notes file and the log table (see below). Do not open the public repo for notes.

## Onboarding script

Read this to each player, word for word. Facilitator reads the bold lines aloud.

1. **"This is a testnet demo. It uses test HBAR with no value. Nothing you do here costs real money."**
2. **"Step one: get a testnet account and free test HBAR from the Hedera faucet. The link is on this page. Create the account in your own wallet app. I won't ask for your key or your seed phrase, and I won't touch your wallet."**
3. **"Step two: connect HashPack. Tap Connect on the onboarding screen and approve the connection in HashPack. Only you approve anything in your wallet."**
4. **"Step three: play one round. Swipe UP or DOWN. Your entry fee is a small test amount and is paid from your wallet. Confirm the payment in HashPack yourself."**
5. **"If the payment doesn't settle, the app will say so. Your entry wasn't taken, and nothing was charged. Don't retry on your own. Tell me, and I'll note it and we decide together what to do next."**
6. **"You can stop at any time. Tell me if you want your notes removed and I will remove them."**

Steps 1 to 3 are the onboarding. Step 4 is the first paid pick. Stop there: the reveal, Verify and ledger are for the team to show after the round.

### Session rules

- Time limit: 10 minutes per player, from the first onboarding step to the outcome. At 10 minutes, record "abandoned" and move on.
- A payment that does not settle is recorded as `PAYMENT_NOT_SETTLED`. The player may start a new pick only after saying they want to try again. Each attempt is a new log row.
- `PAYMENT_REPLAYED` means the same payment was reused. Stop that player, record it, and do not send another payment from the facilitator side.
- `ENTRY_CLOSED` means the round window closed. Wait for the next round; do not extend the window.
- `GHOST_PAUSED` or `UPSTREAM_UNAVAILABLE`: record it, tell the player to try in a few minutes, and tell the team lead.

## What to observe

- **Seconds to first swipe.** Goal: 10 seconds or less from opening the app. Time it from page load.
- **Hesitation.** Each step where the player pauses for more than 5 seconds. Record the step name and the actual seconds, not yes or no.
- **Error codes shown.** Copy the code from the screen: `ENTRY_CLOSED`, `PAYMENT_NOT_SETTLED`, `PAYMENT_REPLAYED`, `GHOST_PAUSED`, `UPSTREAM_UNAVAILABLE`, or any other code.
- **Words of confusion.** Quote what the player says, word for word, when they say they don't understand something.
- **Whether a paid pick finished.** Yes if the pick was accepted and the round was recorded. Otherwise record where it stopped.

## Log template

One row per session. Add a row for each new attempt. Keep raw notes in the team's private store, not in git.

| Session | Start time (IST) | Device | Wallet type | Step | Hesitation (s) | Error code | Outcome | Payer account ID |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 18:05 | iOS Safari | HashPack | 4 pick | 7 | none | paid | 0.0.123456 |

- **Outcome** is one of `paid`, `not paid`, `abandoned`. Add ` (team)` for a team test wallet, for example `paid (team)`.
- **Payer account ID** is filled only when the player paid. Leave it empty otherwise.
- **Step** is one of `1 faucet`, `2 HashPack`, `3 connect`, `4 pick`, or a screen name if the player went elsewhere.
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

**Private notes.** Raw notes and the log with session rows stay in the team's private store, never in git, never in a public channel.

**Consent and removal.** The facilitator gets consent before logging anything. A player can ask to be removed from the notes at any time; delete their rows from the private store and record only "removed" in the aggregate.

## Dry run

Target: two team members follow this script on `/onboarding` once the onboarding issue is live, and write at least two log rows.

Until then, do a paper walkthrough:

1. Read the script aloud. Time it.
2. Walk the spec's screens in order: Onboarding, Race (home), Live race, Reveal card, Verify panel. Write down what the player sees at each step and any place the script does not match the screen.
3. Fill two log rows with made-up session values marked `dry run` in the Outcome column, then delete them before the real session.

## After the session

- Count the outside paid rows. Team rows do not count.
- Record the error codes and hesitation seconds that occurred more than once.
- Write the aggregate counts in the team's summary, not the raw log.
