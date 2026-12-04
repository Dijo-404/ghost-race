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

`lib/pay.ts` pays entry and fortune requests by asking HashPack for a direct HBAR transfer and retrying with an `X-PAYMENT` header. This is not the x402 facilitator flow in [docs/x402.md](../../docs/x402.md): the header name, the requirement fields and the transaction shape must change before a browser payment can settle through the facilitator. Until then, treat the browser payment path as not verified.

## How to add a module

- New screen: create `app/<route>/page.tsx` (plus `app/<route>/[id]/` for dynamic routes). Add a tab in `components/Nav.tsx` only for a top-level screen.
- New component: `components/<area>/<Name>.tsx` with a named export. Add `'use client'` only when it uses hooks or browser APIs.
- New library code: put it in `lib/<name>.ts` with a `*.test.ts` beside it. Keep the exported signatures of existing functions.
- Colors: use the tokens in `globals.css` (`text-ghost`, `text-player`, `text-win`, `text-fail`).
