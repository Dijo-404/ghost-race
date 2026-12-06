# Uniswap API feedback

**Submitted December 6, 2026.** The Ghost Race team submitted the Uniswap Hackathon Feedback form for ETHGlobal Agentic Markets with a link to this file. Uniswap confirmed receipt.

## Probe log

- 2026-12-04: The initial live probe made quote calls without moving funds. [Issue #18](https://github.com/Dijo-404/ghost-race/issues/18#issuecomment-7414205653).
- 2026-12-05: Follow-up probes confirmed HTTP 200 for `/check_approval` and HTTP 401 for an unauthenticated `/quote`. Live swap execution remains unverified. [Probe details](#docs-gaps).

## What worked

- 2026-12-04 14:21Z, `POST /quote`, mainnet (chainId 1), 1 WETH to USDC: live quote returned 1583.77 USDC (issue #18 comment 7414205653).
- 2026-12-04 14:21Z, `POST /quote` with `slippageTolerance` (percent, e.g. 0.5): accepted and echoed back as `quote.slippage` (same comment).
- 2026-12-04 14:21Z, `POST /quote` on Ethereum Sepolia (11155111) and Unichain Sepolia (1301): both returned a `CLASSIC` quote, 46845.50 and 24253.56 USDC per WETH. The probe notes the Sepolia prices are thin-pool and not meaningful (same comment).
- 2026-12-04 08:17Z, endpoint names `/quote`, `/check_approval` and `/swap` confirmed on the Uniswap overview page (issue #18 comment https://github.com/Dijo-404/ghost-race/issues/18#issuecomment-7405750066). Names only; request fields were not checked there.
- 2026-12-04, Permit2 canonical address `0x000000000022D473030F116dDEE9F6B43aC78BA3` has deployed code on Ethereum Sepolia: read-only `eth_getCode` on the public Sepolia RPC returned 9152 bytes of code. Live, read-only.
- 2026-12-04, Uniswap swapping API concept page (https://developers.uniswap.org/docs/trading/swapping-api/concepts/permit2, read through its llms.mdx mirror): Permit2 is the default. `/check_approval` returns approval calldata "only if approval is required". The signature from `/quote` goes into `/swap` "exactly as returned" and "without modification", and is valid only for that quote. Docs read, not live: not yet observed live.

## What broke

- 2026-12-04 14:21Z, `POST /quote` without a swapper: `400 "swapper" is required` (issue #18 comment 7414205653). The settlement client did not send it, so every live scoring quote would have failed. The probe commit added a placeholder swapper for scoring quotes. Change: list `swapper` as a required field in the spec's scoring-quote section; the spec does not name it.
- 2026-12-04 14:21Z, `routingPreference: "CLASSIC"` rejected with `RequestValidationError`. The probe found `BEST_PRICE` or `FASTEST` accepted (same comment).
- 2026-12-04 14:21Z, `routingPreference: "BEST_PRICE"` alone returned a UniswapX `DUTCH_V2` quote on mainnet with no `quote.output.amount`; the amount sits at `quote.orderInfo.outputs[0].startAmount`. Adding `protocols: ["V2","V3","V4"]` returned a `CLASSIC` quote with `quote.output.amount` (same comment). A client that reads `quote.output.amount` by default gets no price.

## Docs gaps

- 2026-12-04 08:17Z, base URL `https://trade-api.gateway.uniswap.org/v1`: spec figure, marked "Confirm the endpoint names below against the current docs" in `docs/spec.md`. The overview-page check covered endpoint names only. Live: the probe comment does not record which base URL it called.
- 2026-12-04 14:21Z, `POST /quote`: spec name. Live name is `/quote`, which returned quotes and a 400 body. The spec omits the fields the live API requires (`swapper`) and the routing fields it needs (`routingPreference`, `protocols`).
- 2026-12-05, `POST /check_approval`: spec name. Live name `/check_approval` confirmed: `route --approval` sent `{walletAddress, token, amount, chainId}` for WETH on chains 1, 11155111 and 1301 and got HTTP 200 each time before the quote call. The probe does not record the response body, so the approval calldata shape is not yet observed.
- 2026-12-04 13:08Z, `POST /swap`: spec name. Live name: not yet observed. Body shape (`quote` nested, `permitData`, `signature`) is unverified against the live API (issue #27 comment https://github.com/Dijo-404/ghost-race/issues/27#issuecomment-7412432566).
- 2026-12-05, rate limit of 6 requests per second per key: spec figure. Live: 14 simultaneous `POST /quote` calls with one key returned 8 HTTP 200 and 6 HTTP 429, so a limit is enforced and answers 429. The 429 body and any `Retry-After` header were not recorded, and the exact threshold was not measured. The client sets `RATE_PER_SEC = 6` in `services/settlement/src/uniswap.ts` and retries 429 with backoff (fake-fetch tests).
- 2026-12-05, `ACCESS_DENIED`: spec says a call without a key returns it. Live: `POST /quote` without `x-api-key` returned HTTP 401 with `{"errorCode":"Unauthorized","detail":"Unauthenticated api key or session",...}`. The code is `Unauthorized`, not `ACCESS_DENIED`. The client maps HTTP 401 and 403 to its own `ACCESS_DENIED` (`services/settlement/src/uniswap.ts`).
- Testnet route question (mentor question in `docs/spec.md`): the mentor answer is not recorded in this repo. Probe result, 2026-12-04 14:21Z: quotes returned on Sepolia (11155111) and Unichain Sepolia (1301). `SWAP_CHAIN_ID=11155111` was chosen. No swap was executed, so no swap route is confirmed and no swap hash exists.
- 2026-12-05, quote stability between open and close: live pair from round r-2026-12-05T07:25Z, 1 WETH to USDC on mainnet, five minutes apart: open quote 1408.048189 (quoteId 01a24517-8ac0-8000-bf79-c73f77dc0100, requested 07:25:00.308Z) and close quote 1409.428717 (quoteId 01a2451c-231f-8000-b515-c73f77dc0100, requested 07:30:00.558Z), a +10 bps move. Quotes are fresh per request, not stable across five minutes, as expected; the settlement service requests a new one for each phase.
- 2026-12-04, `/check_approval`: the approval amount is not stated in the docs. Whether the live API asks for `approve(Permit2, maxUint256)` is not yet observed live. A third-party GitHub PR reports it did (anecdote, not verified by us). Our executor ignores the API amount and sends its own `approve(Permit2, amountIn)`.
- 2026-12-04, permit fields: the concept page does not name the Permit2 address or the `permitData` structure (`domain`, `types`, `values`, `details.amount`, `details.expiration`, `spender`). It says a `permitAmount` request field can limit the permit amount, without a default value. Our permit checks assume the Permit2 PermitSingle shape. Not yet observed live.
- 2026-12-04, permit amount: the Uniswap Swapping API FAQ and the `/quote` reference list `permitAmount` as `FULL` or `EXACT`, default `FULL` (the maximum uint256 amount); `EXACT` limits the permit to this swap. The swap quote request now sends `permitAmount: "EXACT"`. Not yet observed live: that the returned `permitData` is amount-limited with a short expiry. Permit values are strict: an extra field in `permitData.values` vetoes as `permit_invalid`. Check that on the live run.
- 2026-12-04, docs links: the docs site answers `https://developers.uniswap.org/docs/...` with `303` to an `http://` URL on the same host. We did not follow the downgrade; the `https://…/llms.mdx/…` mirror of the same page was read instead.

- 2026-12-04 (live, read-only `POST /quote`, one call): USDC to WETH on Sepolia (11155111), `direction` UP, 5 USDC in. Result: HTTP 200, `routing: CLASSIC`, a route is returned (no `NO_ROUTE`), `amountOut` 106215970729248 wei WETH, `permitData` present. That implies about 47,077 USDC per WETH, far above the mainnet reference price used by the guard (about 5,000 in tests). So the UP executor would veto this pool as `price_above_reference` before any approval. The Sepolia pool and the mainnet reference disagree; UP trades on Sepolia need a pool near the reference. No swap, approval or signature was made.

## Suggestions

- 2026-12-04 14:21Z: state `swapper`, `routingPreference` (`BEST_PRICE` or `FASTEST`) and `protocols` in the quote docs. The first live call needed a probe to find them (issue #18 comment 7414205653).
- 2026-12-04 14:21Z: return the amount in the same field for every quote type, or document where each type keeps it. `BEST_PRICE` alone moved it to `quote.orderInfo.outputs[0].startAmount` (same comment).
- 2026-12-04 13:08Z: publish a swap example with the nested `quote`, `permitData` and `signature` fields. The swap flow depends on them and none has been checked live (issue #27 comment 7412432566).

## Form text

Summary (under 120 words):

Ghost Race uses Uniswap Trading API quotes to price five-minute rounds on Ethereum mainnet. Live mainnet and Sepolia quotes and `/check_approval` succeeded. `/quote` required `swapper`, and `BEST_PRICE` returned a UniswapX quote without `quote.output.amount`. A burst of 14 quotes returned eight HTTP 200 and six HTTP 429 responses. The Sepolia UP quote breached our independent price limit, so the executor would veto it. Live swap execution and its response shape remain unverified. See the [dated probe log](https://github.com/Dijo-404/ghost-race/blob/main/FEEDBACK.md).

The summary and answers below were prepared for the [Uniswap Hackathon Feedback form](https://developers.uniswap.org/hackathon-feedback).

- The hackathon was ETHGlobal Agentic Markets. The project is agentic, and the integration succeeded for live round quotes.
- The biggest blocker was that `/quote` required `swapper`, and `BEST_PRICE` could return a `DUTCH_V2` quote with the output amount in a different field.
- The hardest part of building the agent was finding a Sepolia route close enough to the mainnet reference price to pass the agent's safety limit.
- We used technical documentation.
- A complete example would help if it showed fields for each quote type, exact-amount Permit2 approvals, and how to pass the resulting data to `/swap`.
- Mainnet and Sepolia quotes returned live and echoed `slippageTolerance`. The live `/swap` response shape remains unverified.

The submitter supplies contact details, elapsed integration time, ratings, future plans and consent based on their own experience.
