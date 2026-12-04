# Protocol contract

Single source of truth for the commit-reveal protocol. Every service and the web app must match it byte for byte. Where this file and `docs/spec.md` disagree, this file wins; changes go through a PR that updates both and tags the affected area owners.

## Constants

Exported from `packages/protocol/src/constants.ts`, mirrored in `services/ghost`.

| Name | Value |
| --- | --- |
| `ROUND_SECONDS` | 300 |
| `SEAL_LEAD_SECONDS` | 60 (commit posted at T−60 s) |
| `ENTRY_WINDOW_SECONDS` | 60 |
| `REVEAL_GRACE_SECONDS` | 600 (no reveal this long after close = ghost loss) |
| `FLAT_BAND_BPS` | 3 (moves inside ±3 bps are FLAT) |
| `P_UP_LONG` / `P_UP_SHORT` | 0.55 / 0.45 |
| `MAX_SLIP_BPS_CAP` | 100 |
| `HCS_MAX_BYTES` | 1024 |
| `PAIR` | WETH → USDC, notional 1 WETH (`amountIn` = `1000000000000000000`) |

## IDs

- Race round: `r-YYYY-MM-DDTHH:MMZ`, UTC, aligned to a 5-minute boundary. It names the round's open time `opensAt`.
- Fortune: `f-` followed by 8 lowercase hex characters.
- Hedera account: `0.0.N`. Hedera transaction ID: `0.0.N@seconds.nanos`. Consensus timestamps: `seconds.nanos` as returned by the Mirror Node. The Mirror Node REST path and HashScan write a transaction ID as `0.0.N-seconds-nanos`; convert by replacing `@` with `-` and `.` between seconds and nanos with `-`.

## Hashing

```
commitment = lowercase_hex(sha256( utf8(JCS(plan)) || 0x7C || utf8(salt) ))
```

- `JCS` is RFC 8785 canonical JSON. `0x7C` is the `|` character.
- `salt` is 32 bytes from a cryptographic RNG, written as 64 lowercase hex characters, and hashed as that hex text, not as raw bytes.
- Plans may contain numbers only as integers or decimals that never need exponent notation (at most 4 decimal places, magnitude below 1e15). Integer-valued floats (`5.0`) must serialize as `5`.
- Money amounts and prices that can exceed 2^53 are strings.
- `docs/test-vectors.json` is the conformance suite. TypeScript and Python both pass it unchanged.

## Topics

| Topic | Holds | Submit key |
| --- | --- | --- |
| `commits` | `commit`, `reveal` | ghost key |
| `rounds` | `quote`, `pick`, `result`, `settle` | operator key |
| `ledger` | `ledger` | 1-of-2 threshold of ghost key and operator key |

Topic IDs are published in ENS record `hedera.topics` as `{"commits":"0.0.A","rounds":"0.0.B","ledger":"0.0.C"}`. The envs `TOPIC_COMMITS`, `TOPIC_ROUNDS` and `TOPIC_LEDGER` hold the same IDs for services.

## Messages

Every message is UTF-8 JSON, at most 1,024 bytes, with `"v":1` and a `type`. Unknown extra fields are ignored by readers. Timestamps in message bodies are ISO 8601 UTC with a `Z`; trust for ordering comes only from HCS consensus timestamps.

```json
{"v":1,"type":"commit","game":"race","id":"r-2026-12-05T10:05Z","ghost":"moth.<parent>.eth","commitment":"9f2c…","opensAt":"2026-12-05T10:05:00Z","closesAt":"2026-12-05T10:10:00Z"}
{"v":1,"type":"commit","game":"fortune","id":"f-1a2b3c4d","ghost":"moth.<parent>.eth","commitment":"c41d…","opensAt":"2026-12-05T10:07:31Z","closesAt":"2026-12-06T10:07:31Z"}
{"v":1,"type":"reveal","game":"race","id":"r-2026-12-05T10:05Z","plan":{"dir":"DOWN","pUp":0.38,"sizeUsd":5,"maxSlipBps":50},"salt":"a71e…","swapTx":"0x…","swapError":null}
{"v":1,"type":"reveal","game":"fortune","id":"f-1a2b3c4d","plan":{"asset":"ETH","cmp":"lt","threshold":"3400.00","deadline":"2026-12-06T10:07:31Z","text":"…"},"salt":"b2c3…"}
{"v":1,"type":"quote","id":"r-2026-12-05T10:05Z","phase":"open","chainId":1,"tokenIn":"WETH","tokenOut":"USDC","amountIn":"1000000000000000000","amountOut":"3412550000","quoteId":"…","requestedAt":"2026-12-05T10:05:00Z"}
{"v":1,"type":"pick","id":"r-2026-12-05T10:05Z","player":"0.0.123456","choice":"UP","paymentTx":"0.0.123456@1764929110.000000000"}
{"v":1,"type":"result","id":"r-2026-12-05T10:05Z","status":"ok","moveBps":-12,"flat":false,"ghostDir":"DOWN","ghostCorrect":true,"brier":0.1444}
{"v":1,"type":"result","id":"r-2026-12-05T10:15Z","status":"void","reason":"quote_unavailable"}
{"v":1,"type":"result","id":"f-1a2b3c4d","status":"ok","hit":true,"price":"3380.12"}
{"v":1,"type":"settle","id":"r-2026-12-05T10:05Z","player":"0.0.123456","outcome":"player_beats_ghost","refundTx":"0.0.G@1764929500.000000000"}
{"v":1,"type":"ledger","kind":"revenue","source":"entry","amount":"50000000","unit":"tinybar","payer":"0.0.123456","tx":"0.0.123456@1764929110.000000000","ref":"r-2026-12-05T10:05Z"}
```

Field rules:

- `plan` for a race: `dir` is `UP`, `DOWN` or `FLAT`; `pUp` in [0,1]; `sizeUsd` ≥ 0; `maxSlipBps` integer in [0,100]. For a fortune: `asset`, `cmp` (`lt` or `gt`), `threshold` (decimal USD string), `deadline` (ISO UTC), `text`.
- `reveal.swapTx` is the testnet transaction hash or `null`; `swapError` is a short string or `null`. Never fake a swap.
- `quote.phase` is `open` or `close`. A fortune has only a `close` quote, taken at its deadline. Price = `amountOut / 1e6` divided by `amountIn / 1e18`.
- `result.status` is `ok` or `void`. A void race refunds every entry. A void result carries `reason`: `quote_unavailable`, `duplicate_commit`, `ghost_paused` or `missing_reveal`.
- `settle.outcome` is `player_beats_ghost`, `tie`, `ghost_wins`, `both_lose` or `void`. `void` means the round was voided and the entry was refunded. `refundTx` is set only for `player_beats_ghost` and `void`.
- `ledger.kind` is `revenue`, `cost` or `veto`. `unit` is `tinybar` or `wei`: Sepolia gas costs use `wei`, everything else `tinybar`, and the two are never summed. Cost entries may carry `payee` (the account or address paid). `source` is `entry`, `fortune`, `refund`, `hcs`, `gas`, `input` or `guardrail`. `ref` is the round or fortune ID the entry belongs to.

## Scoring

```
move_bps = round_half_away_from_zero((close − open) / open × 10_000)    integer, exact decimal arithmetic
flat     = |move_bps| ≤ 3                                               tested on the rounded integer
side correct: direction matches sign(move_bps), or direction is FLAT and flat is true
brier    = (pUp − outcomeUp)²     outcomeUp = 1 if move_bps > 3 else 0   (FLAT band moves count 0)
         result.brier is rounded to 4 decimals; the ENS record brier to 3 decimals
```

A player's choice is UP or DOWN only. Outcome table:

| Player | Ghost | `settle.outcome` | Entry fee |
| --- | --- | --- | --- |
| Correct | Wrong | `player_beats_ghost` | refunded |
| Correct | Correct | `tie` | kept |
| Wrong | Correct | `ghost_wins` | kept |
| Wrong | Wrong | `both_lose` | kept |

A flat move makes every UP or DOWN pick wrong. The ghost is correct on FLAT only when the move is flat.

A fortune is a hit when its claim holds at the deadline quote: `lt` means price < threshold, `gt` means price > threshold.

## Verify rules

Run in the browser from Mirror Node data. Each rule returns `{ok, reason, evidence}`; any failure shows red.

1. Exactly one `commit` for this ghost and ID. Two or more voids the round as a ghost loss.
2. The commit's consensus timestamp is before `opensAt` (race) or before `closesAt` (fortune).
3. `commitment` equals the hash recomputed from the revealed `plan` and `salt`.
4. The reveal's consensus timestamp is after `closesAt`. No reveal within `REVEAL_GRACE_SECONDS` of close is a ghost loss.
5. The `rounds` quotes reproduce `move_bps` and the result shown.
6. Race only, evidence not scoring: `swapTx` exists on the testnet explorer, its direction matches `dir`, and its observed USD size is within `maxSlipBps` of `plan.sizeUsd`. Slippage bps = `|plan.sizeUsd - observed.sizeUsd| / plan.sizeUsd * 10000`, rounded to 1e-6 bps; the rule passes when it is `<= maxSlipBps`. The tolerance is symmetric, so a favourable overshoot counts the same as a shortfall. A plan size that is not above 0 or not finite fails closed. When `swapTx` is null the rule returns `ok: true` with reason `swap_skipped` and shows the `swapError`; the round still scores.

Verify has no clock. A missing reveal returns `ok: false` with reason `reveal_missing`; callers show "waiting" until `closesAt + REVEAL_GRACE_SECONDS` has passed on their own clock.

## Honesty rules the code must keep

- No second commit for an ID, ever. `/commit` is idempotent and returns the first one.
- Salts and plans never leave the ghost service before reveal.
- Scoring uses quotes only, never swap profit.
