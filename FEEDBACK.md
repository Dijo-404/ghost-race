# Uniswap API feedback

Written as we go. Submitted with the Uniswap Developer Feedback Form.

Status on 2026-12-04: no live Uniswap API call has been made from this project yet. There is no API key and no funded testnet wallet in the repo. Entries below cite code, tests and issue comments only. Anything not observed live is marked "not yet observed".

## What worked

- 2026-12-04, client code: `services/settlement/src/uniswap.ts` (commit 8ffa578, fixes in 8b7bb35) maps HTTP 401 and 403 to a typed `ACCESS_DENIED` error, and sends the key in the `x-api-key` header. Covered by `uniswap.test.ts` with fake fetch only. Source: issue #18 comment and commit log.
- 2026-12-04, swap executor: issue #27 comment (https://github.com/Dijo-404/ghost-race/issues/27#issuecomment-7412432566) reports 24 tests passing against a fake Uniswap client. The route returns 400 on bad input and never 500. This is unit-test evidence only.
- 2026-12-04, route probe: issue #51 comment (https://github.com/Dijo-404/ghost-race/issues/51#issuecomment-7405846336) reports 8 fake-fetch tests in `scripts/src/route.test.ts` covering a usable quote, a verbatim 4xx body, pacing and exit codes. No live run.

## What broke

- None observed live. The fake-fetch tests above cannot show live API failures.
- 2026-12-04: the spec's swap body (`quote` nested, `permitData`, `signature`) is unverified. Issue #27 comment: "Swap body shape ... is unverified against the live API."
- 2026-12-04: the Uniswap endpoint and token addresses used by the route probe still need checking against current docs. Issue #51 comment.

## Docs gaps

- Base URL `https://trade-api.gateway.uniswap.org/v1`: taken from `docs/spec.md`, marked there as "Confirm the endpoint names below against the current docs". Not yet confirmed.
- `POST /quote`: spec name. Live name: not yet observed.
- `POST /check_approval`: spec name. Live name: not yet observed.
- `POST /swap`: spec name. Live name: not yet observed. Body shape unverified (see What broke).
- Rate limit of 6 requests per second per key: spec figure. Live behaviour under the shared bucket: not yet observed. The `RATE_LIMITED` code exists in the client, but no live 429 has been seen.
- Testnet route question (mentor question in `docs/spec.md`): "which testnet has a usable WETH/USDC route through the API right now?" Answer: not yet recorded. Sepolia (chainId 11155111) appears in the token list in `uniswap.ts`, but no route has been checked.
- Quote stability between open and close: not yet observed. Needs live quotes at T0 and T0+5 min.

## Suggestions

- None yet. Suggestions will follow once live quote and error responses are observed.
- Once a live run happens, record each quote's `quoteId`, `chainId`, `amountOut` and `requestedAt`, the endpoint name used and the exact error text. Keys and wallet secrets stay out of this file.

## Form text

Summary (under 120 words):

Ghost Race uses the Uniswap Trading API in two places. Read-only quotes price every round, WETH to USDC on Ethereum mainnet. The ghost also runs a small testnet swap through the API. So far the project has built and unit-tested the client, the error mapping and the swap executor with fake responses. No live API call has been made yet, so this feedback reports code and spec observations, not live results. Unconfirmed live: endpoint names, swap body shape, rate-limit behaviour and a usable testnet route. Full log: https://github.com/Dijo-404/ghost-race/blob/main/FEEDBACK.md

Short answers:

- What worked: client, error mapping and swap executor pass fake-response tests. No live result yet.
- What broke: nothing observed live yet.
- Docs gaps: the spec's endpoint names and swap body shape need confirming against current docs.
- Overall rating: not yet rated, pending a live run.
