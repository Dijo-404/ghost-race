# @ghost/web

Next.js (App Router, TypeScript) frontend: the race, live, reveal, verify, fortune, ghost profile, ledger and onboarding screens.

## Run and test

From the repo root (npm workspaces):

```bash
npm run dev -w @ghost/web        # http://localhost:3000
npm run build -w @ghost/web      # next build (heavy; not needed for local work)
npm run typecheck -w @ghost/web
npm run lint -w @ghost/web
npm run test -w @ghost/web       # vitest run
```

Set public values in `apps/web/.env.local` (`NEXT_PUBLIC_*` only; see `.env.example`). Next.js does not read the repo-root `.env`. To click through without any backend, run `NEXT_PUBLIC_USE_MOCK=true npm run dev -w @ghost/web`; the steps are in [docs/run.md](../../docs/run.md#mock-mode-web-only).

## Screen map

| Route | Folder | Screen |
| --- | --- | --- |
| `/` | `app/page.tsx` | Race (home): current round, entry, sealed badge |
| `/live` | `app/live/` | Live race |
| `/reveal/[id]` | `app/reveal/[id]/` | Reveal card: verdict, refund status |
| `/verify/[id]` | `app/verify/[id]/` | Verify: six rules, tamper control, swap check |
| `/fortune` | `app/fortune/` | Buy a Ghost's Fortune |
| `/fortune/[id]` | `app/fortune/[id]/` | Sealed fortune, then the reveal |
| `/share/f/[id]` | `app/share/f/[id]/` | Shareable fortune page |
| `/ghost` | `app/ghost/` | Ghost profile: ENS name, record, stats with `n` |
| `/ledger` | `app/ledger/` | Ledger: revenue, costs, net, outside payers |
| `/onboarding` | `app/onboarding/` | Get started: wallet and testnet account |
| `/dev/chart` | `app/dev/chart/` | Chart demo. Returns 404 in production builds |

The bottom tab bar in `components/Nav.tsx` lists the top-level screens (`/`, `/live`, `/fortune`, `/ghost`, `/ledger`, `/onboarding`). The `[id]` screens are reached from links. Each screen owns one folder.

## Folder map

- `app/`: routes, `layout.tsx` (viewport, wordmark, nav), `globals.css` (Tailwind theme tokens: `ghost`, `player`, `win`, `fail`).
- `components/`: shared UI, one folder per screen area (`race`, `live`, `reveal`, `verify`, `fortune`, `ghost`, `ledger`, `onboard`, `share`, `chart`). `Nav.tsx` is the only shared navigation.
- `lib/api.ts`, `lib/api.types.ts`: client for [docs/contracts/api.md](../../docs/contracts/api.md). With `NEXT_PUBLIC_USE_MOCK=true` every call returns data from `lib/mock.ts`.
- `lib/mock.ts`: canned data for mock mode. `NEXT_PUBLIC_MOCK_ROUND_STATE` picks the round state (`sealed`, `entry`, `racing`, `closed`, `revealed`, `void`).
- `lib/mirror.ts`: reads the commits, rounds and ledger topics from the Mirror Node for Verify (`fetchVerifyInput`).
- `lib/ens.ts`: ENS reads for the ghost name: topic IDs, the `ghostrace.record` text record, and identity checks.
- `lib/pay.ts`, `lib/wallet.ts`: entry and fortune payment through HashPack. See the x402 note below.
- `lib/env.ts`: typed `NEXT_PUBLIC_*` access with defaults. `lib/links.ts`: HashScan, Sepolia and ENS link builders.

## Verify

Verify runs entirely in the browser. It calls `verifyRound` from `@ghost/protocol/verify` with input read from the Mirror Node (`lib/mirror.ts`) and ENS (`lib/ens.ts`). It never calls our servers. The tamper control (`components/verify/tamper.ts`) changes the first character of the salt in a local copy, and that copy is checked only.

Green and red are for Verify only. Other screens use the neutral tokens.

## x402 status

Entry fees and fortunes follow the facilitator-settled x402 v2 scheme in [docs/x402.md](../../docs/x402.md). `lib/pay.ts` reads a v2 402 on `hedera:testnet`, asks HashPack to sign a `TransferTransaction` and retries once with a `PAYMENT-SIGNATURE` header. The facilitator co-signs and submits.

Wallet choice: the existing `@walletconnect/sign-client` pairing flow stays, and `lib/wallet.ts` decodes the reply itself. The official `@hashgraph/hedera-wallet-connect` package would replace the pairing flow and the onboarding URI display, and it needs the same protobuf types, so it was not added. The protobuf types come from `@hiero-ledger/proto`, the same package the SDK uses. Its copy in `apps/web/node_modules` is separate from the SDK's, so the bundle carries both.

Wire format, from the Hedera Wallet Connect source (`DAppSigner.signTransaction`): request `hedera_signTransaction` with `params: { signerAccountId: "hedera:testnet:<payer>", transactionBody: <base64 of one node's TransactionBody> }`; the reply is `{ signatureMap: <base64 SignatureMap> }`. The signed bytes are the `TransactionList` with the body and the payer's signature pairs, as base64.

Checks before the payment is returned: the payer's signature verifies against the key the Mirror Node reports for the payer account; `checkTransfer` refuses any amount, payee, payer, fee payer, token or NFT difference from the 402. The browser does not verify the fee payer's signature, which the facilitator adds.

Unconfirmed, so kept as shortcuts in `lib/wallet.ts`: node `0.0.3` and the SDK default valid duration of 120 s. `docs/x402.md` does not name the node or the window the facilitator accepts.

Not checked live: no HashPack testnet run has been made. It needs a person with a funded testnet account and a WalletConnect project ID.

## How to add a module

- New screen: create `app/<route>/page.tsx` (plus `app/<route>/[id]/` for dynamic routes). Add a tab in `components/Nav.tsx` only for a top-level screen.
- New component: `components/<area>/<Name>.tsx` with a named export. Add `'use client'` only when it uses hooks or browser APIs.
- New library code: put it in `lib/<name>.ts` with a `*.test.ts` beside it. Keep the exported signatures of existing functions.
- Colors: use the tokens in `globals.css` (`text-ghost`, `text-player`, `text-win`, `text-fail`).
