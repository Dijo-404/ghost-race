# Internal service contract

How `ghost`, `settlement` and `api` talk to each other. Each service can be built and tested alone against a mock of the others; these shapes are the mock.

## Ownership

| Concern | Owner |
| --- | --- |
| Plans, salts, commits, reveals, refunds (ghost account key) | `ghost` |
| Uniswap API client, rate limit, price samples, testnet swap and guardrails (EVM key) | `settlement` |
| Round scheduler, quotes, scoring, pick and ledger publishing, ENS record writes (operator key, ENS hot key) | `settlement` |
| x402 routes, read routes, Mirror Node indexer | `api` |
| Shared Postgres cache | schema in `packages/store/schema.sql`, one writer per column as noted there |
| Ghost vault (`secrets`) | `ghost`, its own database via `GHOST_DATABASE_URL` |

The Uniswap client is a single process (`settlement`) so one token bucket covers the 6 requests per second limit. `ghost` reads prices from `settlement` and never calls Uniswap.

## Auth and errors

Ghost error codes: `401 UNAUTHORIZED`, `404 ROUND_NOT_FOUND`, `404 FORTUNE_NOT_FOUND`, `409 TOO_LATE` (commit requested after `opensAt`), `409 COMMIT_PENDING`, `409 REFUND_PENDING`, `422 invalid_request` (bad round id, stamps or body), `423 GHOST_PAUSED`, `425 TOO_EARLY`, `500 INTERNAL` (ghost misconfigured, e.g. `ENS_NAME` unset), `502 UPSTREAM_UNAVAILABLE` (ghost, `POST /refunds` mirror or ledger publish), `503 UPSTREAM_UNAVAILABLE`. `reveal.swapError` is one of `ghost_paused`, `not_planned` (FLAT or size 0), `swap_outcome_unknown`, `settlement_unreachable`, or the guardrail and route error string returned by settlement, including `price_below_reference` (DOWN: the WETH input would exceed `sizeUsd` at the mainnet reference plus `maxSlipBps`; UP: the WETH out is worth more than `sizeUsd` plus `maxSlipBps` at the reference) and `price_above_reference` (UP: the WETH out is worth less than `sizeUsd` minus `maxSlipBps` at the reference) and `no_reference_price` (no mainnet sample in the last 60 s). Approval and permit vetoes: `approval_token_mismatch`, `approval_spender_mismatch` (the API approval names another token or spender than the input token to Permit2), `permit_invalid`, `permit_token_mismatch`, `permit_spender_mismatch` (permit not for the input token to the router), `permit_over_cap` (permit amount above the input cap: the WETH cap for DOWN, the USDC plan for UP), `permit_domain_mismatch` (domain is not Permit2 on the swap chain) and `permit_expiry_too_far` (permit expiry or `sigDeadline` more than 300 s after now).


All internal calls send header `x-internal-token: $INTERNAL_TOKEN`. Missing or wrong token returns `401`. Errors use `{"error":{"code":"…","message":"…"}}`. Internal endpoints are not exposed publicly.

## ghost (`GHOST_URL`, default port 8001)

`GET /health` → `{"ok":true,"paused":false,"version":"0.1.0"}`

`POST /commit` — seal a race plan.
- Request `{"game":"race","id":"r-2026-12-05T10:05Z","opensAt":"…","closesAt":"…"}`
- `200 {"id":"…","commitment":"9f2c…","topicId":"0.0.A","sequence":123,"consensusTimestamp":"…"}`
- Idempotent: a repeated call for the same `id` returns the original commit and never posts a second.
- `423 GHOST_PAUSED` while `GHOST_PAUSED=true`: settlement then voids the round with `ghost_paused`.

`POST /reveal` — publish the reveal after close.
- Request `{"game":"race","id":"r-2026-12-05T10:05Z"}`
- Refused with `425` before `closesAt`. Loads the plan from the vault, asks settlement to execute the swap (below), then posts the `reveal` message.
- `200 {"id":"…","plan":{…},"salt":"…","swapTx":"0x…"|null,"swapError":null|"…","sequence":124,"consensusTimestamp":"…"}`
- Idempotent per `id`.

`POST /fortunes` — seal a fortune right after a paid purchase.
- Request `{"id":"f-1a2b3c4d","buyer":"0.0.123456","paymentTx":"…","horizonSeconds":86400}`
- `200 {"id":"…","commitment":"…","topicId":"0.0.A","sequence":125,"consensusTimestamp":"…","deadline":"…"}`. The claim text is never in the response.
- Idempotent per `id`.

`POST /fortunes/:id/reveal` — publish the fortune reveal at its deadline. `425` before the deadline. `200` same shape as the race reveal without swap fields.

`POST /refunds` — pay an entry fee back from the ghost account.
- Request `{"roundId":"r-… or f-…","account":"0.0.123456","amountTinybar":"50000000","reason":"player_beats_ghost"}`. `reason` is `player_beats_ghost`, `void_round`, `late_entry` or `fortune_seal_failed`.
- `200 {"tx":"0.0.G@1764929500.000000000"}`. Idempotent per (`roundId`, `account`). Writes a `ledger` cost entry itself.
- `409 REFUND_PENDING` while another call holds the row; `503 UPSTREAM_UNAVAILABLE` when the transfer fails; `502 UPSTREAM_UNAVAILABLE` when the mirror read or the ledger publish fails, or the mirror has not caught up past an expired transfer ID. A 409, 502 or 503 writes no ledger entry.

## settlement (`SETTLEMENT_URL`, default port 8002)

`GET /health` → `{"ok":true,"lastRound":"r-…","quoteChain":1}`

`GET /internal/prices?minutes=60` — latest samples from the 15-second sampler, oldest first.
- `200 {"pair":"WETH/USDC","samples":[{"ts":"2026-12-05T10:04:45Z","price":"3412.55","quoteId":"…"}]}`

`POST /internal/swap` — execute a revealed plan as a testnet swap.
- Request `{"roundId":"r-…","dir":"DOWN","sizeUsd":5,"maxSlipBps":50}`. `DOWN` sells WETH for USDC; `UP` buys WETH with `sizeUsd` of USDC.
- `200 {"swapTx":"0x…","error":null,"vetoed":false}`. On a guardrail breach: `{"swapTx":null,"error":"over_daily_cap","vetoed":true}` after writing a `veto` ledger entry. A failed route returns `{"swapTx":null,"error":"…","vetoed":false}`. Always `200`; the round still scores.
- Guardrails run before any signing: token allowlist (WETH, USDC), `MAX_SWAP_USD`, `MAX_DAILY_USD`, slippage at most `min(maxSlipBps, 100)`, kill switch `GHOST_PAUSED`.
- Approvals: the API's `/check_approval` calldata is never broadcast. When it asks for an approval, the executor sends its own `approve(Permit2, amountIn)` on the input token (WETH for DOWN, USDC for UP) on the swap chain, never `maxUint256`. Permit data from `/quote` is checked before signing (Permit2 domain, the input token, router spender, amount at most the cap, expiry and `sigDeadline` at most 300 s away). The ghost never signs the API's types or domain: it builds the canonical Permit2 `PermitSingle` typed data from the checked values.

## api → ghost

`api` calls `POST /fortunes` after verifying the x402 payment, then inserts the `fortunes` row. If the seal fails after payment settled, `api` first writes a `pending_refunds` row (pending until refunded, keyed by `payment_tx`), then asks `ghost` for a `fortune_seal_failed` refund and returns `UPSTREAM_UNAVAILABLE`. A refund that ghost does not accept stays pending; `settlement` retries it with backoff until ghost accepts it. A row with no payer stays pending for an operator to refund by hand.

## api → settlement

`api` calls `GET /internal/prices` to serve the public `GET /api/prices`. No other api-to-settlement call exists.

## Pick hand-off (database, not HTTP)

1. `api` verifies the x402 payment and inserts a `picks` row with `hcs_seq` null.
2. `settlement` polls `picks where hcs_seq is null`, checks the payment settled on the Mirror Node and fell inside the entry window, posts the `pick` message and the `ledger` revenue entry, then sets `hcs_seq`. A payment that settled outside the window gets no `pick` message: `outcome` becomes `late` and settlement asks `ghost` for a `late_entry` refund. `api` checks the window before taking payment; this covers the race where it closes mid-payment.
3. After the result, `settlement` posts `settle` messages, asks `ghost` for refunds, and sets `outcome` and `refund_tx`.

## Ledger writers

`ghost` writes cost entries for what it spends itself (refunds). `settlement` writes revenue entries, gas costs and vetoes. `api` writes none.
