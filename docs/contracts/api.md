# Public API contract

Served by `services/api`, consumed by `apps/web`. The web app mocks these shapes until the service is live. Verify never depends on this API; it reads Hedera directly.

Conventions:

- JSON over HTTP, base path `/api`, CORS limited to `CORS_ORIGIN`.
- Amounts in tinybar are decimal strings. Times are ISO 8601 UTC. Consensus timestamps are Mirror Node `seconds.nanos` strings.
- `HcsRef` = `{"topicId":"0.0.T","sequence":123,"consensusTimestamp":"1764929110.123456789","url":"https://hashscan.io/testnet/topic/0.0.T?s=123"}`.
- Errors: HTTP 4xx/5xx with `{"error":{"code":"ENTRY_CLOSED","message":"The entry window closed 3 s ago.","hint":"Wait for the next round."}}`. Every message says what happened and what to do.
- Codes: `ENTRY_CLOSED`, `ROUND_NOT_FOUND`, `FORTUNE_NOT_FOUND`, `INVALID_CHOICE`, `INVALID_PLAYER`, `ALREADY_PICKED`, `PICK_IN_PROGRESS`, `PAYMENT_REPLAYED`, `PAYMENT_NOT_SETTLED`, `GHOST_PAUSED`, `INVALID_HORIZON`, `INVALID_LIMIT`, `UPSTREAM_UNAVAILABLE`, `NOT_FOUND`, `INTERNAL`.

## GET /api/rounds/current

```json
{
  "id": "r-2026-12-05T10:05Z",
  "state": "sealed",
  "opensAt": "2026-12-05T10:05:00Z",
  "entryClosesAt": "2026-12-05T10:06:00Z",
  "closesAt": "2026-12-05T10:10:00Z",
  "entryFeeTinybar": "50000000",
  "commit": { "...HcsRef": "or null before the seal" },
  "openQuote": { "price": "3412.55", "quoteId": "…", "ref": "HcsRef" },
  "serverTime": "2026-12-05T10:05:12Z"
}
```

`state`: `sealed` (scheduled; `commit` is null until the seal lands), `entry` (inside the entry window), `racing`, `closed` (awaiting reveal), `revealed`, `void`.

## GET /api/rounds/:id

```json
{
  "id": "r-2026-12-05T10:05Z",
  "state": "revealed",
  "opensAt": "…", "closesAt": "…",
  "commit": "HcsRef",
  "openQuote": { "price": "3412.55", "quoteId": "…", "ref": "HcsRef" },
  "closeQuote": { "price": "3408.40", "quoteId": "…", "ref": "HcsRef" },
  "picks": [{ "player": "0.0.123456", "choice": "UP", "paymentTx": "0.0.123456@1764929110.000000000", "ref": "HcsRef", "outcome": "player_beats_ghost", "refundTx": "0.0.G@…" }],
  "reveal": { "plan": { "dir": "DOWN", "pUp": 0.38, "sizeUsd": 5, "maxSlipBps": 50 }, "salt": "…", "ref": "HcsRef" },
  "result": { "status": "ok", "moveBps": -12, "flat": false, "ghostDir": "DOWN", "ghostCorrect": true, "brier": 0.1444, "ref": "HcsRef" },
  "swap": { "tx": "0x…", "error": null }
}
```

`reveal`, `result`, `closeQuote` are `null` until they exist. `plan` and `salt` are never present before the reveal message exists on HCS.

## GET /api/rounds?limit=N

Recent rounds, newest first (by `opensAt`). `limit` is an integer from 1 to 50, default 12. Any other value (`0`, `51`, `abc`, `1.5`, an empty value) is `400 INVALID_LIMIT`. An empty cache is `200` with `[]`.

```json
[{
  "id": "r-2026-12-05T10:05Z",
  "state": "revealed",
  "opensAt": "2026-12-05T10:05:00Z",
  "closesAt": "2026-12-05T10:10:00Z",
  "commit": "HcsRef or null",
  "ghostDir": "DOWN",
  "result": { "status": "ok", "moveBps": -12, "flat": false, "ghostCorrect": true },
  "resultRef": "HcsRef or null"
}]
```

- `state` is derived the same way as `GET /api/rounds/current`.
- `ghostDir` is `null` until the reveal is indexed.
- `result` is `null` while the round is unscored. A void round has `result: {"status":"void","moveBps":null,"flat":null,"ghostCorrect":null}`. The list has no `brier` or `reason`; use `GET /api/rounds/:id` for those.
- `resultRef` is the HcsRef of the result message, `null` until it is published.

## POST /api/rounds/:id/pick (x402, entry fee)

Request body `{"choice":"UP","player":"0.0.123456"}`, `choice` is `UP` or `DOWN`.

- No payment header: `402` with the x402 v2 body `{"x402Version":2,"error":"payment required","resource":{"url":"<url>"},"accepts":[{"scheme":"exact","network":"hedera:testnet","asset":"0.0.0","payTo":"<ghost account>","amount":"<ENTRY_FEE_TINYBAR>","maxTimeoutSeconds":60,"extra":{"feePayer":"<fee payer from GET {FACILITATOR_URL}/supported>"}}]}`, the same body base64 in response header `PAYMENT-REQUIRED`. The client retries with request header `PAYMENT-SIGNATURE` (base64 JSON `{"x402Version":2,"resource":{…},"accepted":{…accepts[0]},"payload":{"transaction":"<base64 Hedera transaction>"}}`); a settled payment adds response header `PAYMENT-RESPONSE`. Sources and open items: `docs/x402.md`.
- Paid and accepted: `200 {"pick":{"id":"r-…","player":"0.0.123456","choice":"UP","paymentTx":"…"}}`. The pick is saved as pending; settlement logs it to HCS.
- `409 ENTRY_CLOSED` outside the entry window, or when the round is void or ghost-paused. A void round is one with `void_reason` set or a `refund-needed:<id>` key in `kv`. Both checks run before payment, so no payment is taken. `409 ALREADY_PICKED` when the player already has a pick in this round; it applies to every pick route and runs before payment, so no payment is taken. Two concurrent requests for one account: the second is answered `409 PICK_IN_PROGRESS` with the message "A pick for this account is already being processed." and the hint "No payment was taken. Wait a few seconds, then check My picks before trying again." before payment. The slot is held until the first request finishes, or for 20 s after it is aborted, so a request abandoned mid-settlement still blocks a second one until the facilitator call has ended. A paid request whose account already picked (the race was lost after payment) is answered `409 ALREADY_PICKED` with `"paid": true` and the message "The payment settled, but you already picked in this round."; `paid` is absent on the pre-payment refusal. No pick is saved; the API writes kv `paid-duplicate:<paymentTx>` (`round_id`, `payer`, `amountTinybar`) and logs `paid_duplicate`. No refund is automatic: an operator refunds it from that record. `409 PAYMENT_REPLAYED` if `paymentTx` was already used, including a settled replay of a payment already recorded on a pick (no paid-duplicate record is written). `422 INVALID_CHOICE`, `422 INVALID_PLAYER`.
- Player binding with x402 on (`X402_ENABLED=true`): `player` is checked for format only. The pick and the response `player` are the account that paid: the debited account of the signed transfer, read by `decodePayment` in `packages/pay` before settlement (see the payment handling section below). The facilitator's `payer` is the fee payer and is never used as the player. A body `player` that differs from the payer is ignored: the in-flight and already-picked checks run on the payer, so a payer who already picked is refused before payment. A settled payment always carries its debit account, so `500 INTERNAL` with the hint "Do not retry: the payment settled." is a guard only. If it ever occurs, the API logs `paid_unattributed` with the `paymentTx`, writes the kv key `paid-unattributed:<paymentTx>`, and an operator refunds it from that log.
- A settled payment whose insert fails for a reason other than a replay: `500 INTERNAL` with the hint "Do not retry: the payment settled. An operator must match the paid_unrecorded log entry." The API logs `paid_unrecorded` with `round_id`, `payment_tx` and `payer`. `409 PAYMENT_REPLAYED` is still returned for a replayed insert.
- Free mode (`X402_ENABLED=false`, demo only): the body `player` is the pick's player.

## POST /api/demo/pick (server-side payer fallback)

Used only when the browser x402 payment fails. The API pays `ENTRY_FEE_TINYBAR` from the demo payer account and always records the pick for that account, so the browser player's wallet is never charged. Using it drops the Most Profitable Agent claim: the payer is a team account and its revenue is excluded.

Enabled only when `DEMO_PAYER_ENABLED=true`. Request body `{"choice":"UP","player":"0.0.123456"}`. `choice` is `UP` or `DOWN`. `player` is optional; when sent it must equal `PAYER_ACCOUNT_ID`.

- `200 {"pick":{"id":"r-…","player":"<PAYER_ACCOUNT_ID>","choice":"UP","paymentTx":"0.0.N@sec.nanos"}}`. The pick is saved as pending, as for `POST /api/rounds/:id/pick`.
- `404 NOT_FOUND` when disabled. The route is not reached and no payment is taken.
- `404 ROUND_NOT_FOUND` when no round has opened yet.
- `422 INVALID_CHOICE` when `choice` is not `UP` or `DOWN`. `422 INVALID_PLAYER` when `player` is sent and is not the payer.
- `409 ENTRY_CLOSED` outside the entry window, or when the round is void or ghost-paused (same check as above). `409 ALREADY_PICKED` when the payer already has a demo pick in this round. Both run before payment, so no payment is taken.
- `402 PAYMENT_NOT_SETTLED` when the facilitator does not settle the payment. No pick is saved.
- `503 UPSTREAM_UNAVAILABLE` when the facilitator call fails or times out. No pick is saved.
- `409 PAYMENT_REPLAYED` when `paymentTx` is already recorded, for example by an earlier round.
- A payment that settles after the window closes is saved and the response is `409 ENTRY_CLOSED` with the refund hint, as for the race route.
- `500 INTERNAL` when a settled payment cannot be recorded: the transaction ID is missing or malformed, or the insert fails for a reason other than a replay. The API logs `demo_paid_unrecorded` with the `paymentTx` when known. The hint says not to retry, because the payer was charged; an operator matches the log entry.
- `503 UPSTREAM_UNAVAILABLE` with "The demo payer is not configured" when `PAYER_ACCOUNT_ID` or `PAYER_PRIVATE_KEY` is empty while enabled. Checked before any round lookup or payment. A raw 64-hex key is refused the same way (`services/api/src/routes/demopay.ts`, `packages/pay`).
- The API signs the entry fee with the payer key (DER form, `PrivateKey.toStringDer`) for the requirements it issues, then settles it through the facilitator like a player's payment.

### x402 payment handling (services/api/src/x402.ts, paywall.ts, packages/pay)

- `X402_ENABLED` must be `true` or `false`. Unset outside production means `false`; unset in production stops the API from starting. When `false`, the paywall skips payment and sets `payment.mode` to `free` (demo only).
- Before settlement the API decodes the signed payment (`decodePayment` in `packages/pay`: base64 JSON, then `payload.transaction` as a Hedera `TransferTransaction`). It refuses with `402 PAYMENT_NOT_SETTLED`, without calling the facilitator, unless the transfer is exactly one HBAR debit and one HBAR credit of the same amount, the credit is `payTo` for the requested `amount`, `accepted.network` equals the requested `network`, and the transaction ID account equals `extra.feePayer`. Malformed headers, non-transfer transactions, token or NFT transfers, a third account, unbalanced amounts, a fee payer that moves HBAR, and any approved (allowance) HBAR leg are refused the same way. An approved leg spends an allowance granted to the fee payer, so the debited account need not have signed it.
- The payer is the debited account of that transfer. The reply's `payer` is the fee payer under the x402 scheme and is ignored. Who signed the debit is checked by the facilitator when it submits the transaction, not by the API: this holds only for a non-approved debit, which is why approved legs are refused.
- Settlement calls `POST {FACILITATOR_URL}/settle` with `{"x402Version":2,"paymentPayload":<decoded PAYMENT-SIGNATURE>,"paymentRequirements":{…accepts[0]}}`. Expected reply: `{"success":true,"transaction":"0.0.N@sec.nanos","payer":"0.0.N","network":"hedera:testnet"}`; the live facilitator sends the tx id as `transaction` (seen 2026-12-05 on its reply body, which also carries `network`); the code also accepts the spec's `transactionId`. A 4xx or `success: false` gives `402 PAYMENT_NOT_SETTLED`. A 5xx, a timeout after 5 s or a network error before settlement gives `503 UPSTREAM_UNAVAILABLE`. Once `success: true` is seen, a missing or malformed transaction id or a different `network` gives `500 INTERNAL` with a do-not-retry hint, because the payment is taken.
- Network ID `hedera:testnet` is read from the facilitator's `GET /supported` (checked 2026-12-04) and confirmed by live `/settle` on Blocky402 (2026-12-05): paid entries settled, and a winning pick was refunded from the ghost account. The `PAYMENT-SIGNATURE` payload (base64 of the signed `TransferTransaction`) is accepted by the same live settlements. See `docs/x402.md`.

## POST /api/fortunes (x402, fortune fee)

No body needed. After payment: `200 {"id":"f-1a2b3c4d","commit":"HcsRef","deadline":"2026-12-06T10:07:31Z","feeTinybar":"…"}`. The claim text is never returned. Optional body `{"buyer":"0.0.123456","horizon":"speed"}`; `speed` selects the 10-minute demo horizon.

## GET /api/fortunes/:id

```json
{
  "id": "f-1a2b3c4d",
  "state": "sealed",
  "deadline": "…",
  "commit": "HcsRef",
  "reveal": null,
  "outcome": null
}
```

After reveal: `state` is `revealed`, `reveal` is `{"plan":{…},"salt":"…","ref":"HcsRef"}`, `outcome` is `{"hit":true,"price":"3380.12","closeQuote":{…},"ref":"HcsRef"}`. `state` can also be `void`. A revealed fortune whose result is not yet indexed keeps `reveal` and has `outcome` null, never `hit` null; poll again. A voided close quote publishes a void result and `state` becomes `void`.

## GET /api/ghost/stats

```json
{
  "name": "moth.<parent>.eth",
  "ghostAccount": "0.0.G",
  "topics": { "commits": "0.0.A", "rounds": "0.0.B", "ledger": "0.0.C" },
  "record": { "w": 12, "l": 9, "t": 3, "n": 24, "brier": 0.231, "fortuneHit": "7/11", "updated": "…" },
  "calibration": [{ "bin": "0.40-0.50", "n": 6, "upRate": 0.33 }],
  "fortune": { "hit": 7, "n": 11 }
}
```

The record is the ghost against the market, independent of players. `w` counts rounds where the ghost called UP or DOWN and the move matched. `t` counts rounds where the ghost called FLAT and the move was flat. `l` counts every other scored round, plus ghost-loss voids (`duplicate_commit`, `missing_reveal`). Other voids are excluded. `n = w + l + t`. `brier` averages over rounds with a `result.brier`. `record.brier` and every calibration `upRate` are `null` when there is nothing to average.

## GET /api/ledger

```json
{
  "entries": [{
    "sequence": 41, "consensusTimestamp": "…", "kind": "revenue", "source": "entry",
    "amountTinybar": "50000000", "counterparty": "0.0.123456", "tx": "…", "ref": "r-…",
    "isTeam": false, "url": "https://hashscan.io/testnet/transaction/…"
  }],
  "totals": { "revenueTinybar": "…", "costTinybar": "…", "netTinybar": "…", "gasCostWei": "…", "distinctOutsidePayers": 17 },
  "teamAccounts": ["0.0.111", "0.0.222"]
}
```

Revenue counts only entries with `isTeam: false` whose payment is confirmed settled on the Mirror Node. Entries with unit `wei` are summed only into `gasCostWei`. Entries also carry `unit` and optional `payee`.

## GET /api/players/:account

`:account` must match `0.0.N`. Any other value is `400 INVALID_PLAYER`. An account with no picks is `200` with an empty `picks` list and zero totals, not an error.

```json
{
  "account": "0.0.123456",
  "picks": [{
    "roundId": "r-2026-12-05T10:05Z", "choice": "UP", "outcome": "player_beats_ghost",
    "paymentTx": "0.0.123456@1764929110.000000000", "refundTx": "0.0.G@1764929200.000000000",
    "paidAt": "2026-12-05T10:05:12Z", "ref": "HcsRef"
  }],
  "totals": { "picks": 3, "wins": 1, "losses": 1, "refundedTinybar": "50000000", "paidTinybar": "150000000" }
}
```

- `picks` is newest first and holds at most 100 entries.
- `outcome` is the stored pick outcome: `player_beats_ghost`, `tie`, `ghost_wins`, `both_lose`, `void` or `late`. It is `null` while the round is unscored.
- `refundTx` is the pick's refund transaction, or its refund record when the pick row has none. `null` when not refunded.
- `ref` is the HcsRef of the pick message on the rounds topic, `null` until it is published.
- `totals` covers all the account's picks, not only the 100 listed. `wins` counts `player_beats_ghost`, `losses` counts `ghost_wins`. `refundedTinybar` is refunded picks times `ENTRY_FEE_TINYBAR`. `paidTinybar` sums the confirmed entry revenue on the ledger for these payments.

## GET /api/prices?minutes=60

Public price series for the race chart and the live move, served from the settlement sampler. `minutes` is 1 to 240.

```json
{ "pair": "WETH/USDC", "samples": [{ "ts": "2026-12-05T10:04:45Z", "price": "3412.55" }] }
```

## GET /api/health

`{"ok":true,"version":"0.1.0","db":true,"mirror":true,"ghost":true,"settlement":true}`

`ok` is true only when `db`, `mirror`, `ghost` and `settlement` are all true. The status is 200 whenever the route answers, so a down peer shows in the body. `ghost` and `settlement` probe `GET <GHOST_URL>/health` and `GET <SETTLEMENT_URL>/health` over the private network with a 2.5 s timeout. A peer is up only on HTTP 200 with JSON `ok: true`. Probes send no headers and refuse redirects.
