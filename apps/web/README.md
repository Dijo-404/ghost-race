# @ghost/web

Next.js (App Router, TypeScript) frontend for Ghost Race: the mobile-first race, verify, fortune, profile and ledger screens.

## Run and test

From the repo root (npm workspaces):

```bash
npm run dev -w @ghost/web        # http://localhost:3000
npm run build -w @ghost/web
npm run typecheck -w @ghost/web
npm run lint -w @ghost/web
npm run test -w @ghost/web       # vitest
```

Set public values in the root `.env` (see `.env.example`, `NEXT_PUBLIC_*` only).

## Screen map

| Route | Folder | Screen |
| --- | --- | --- |
| `/` | `app/page.tsx` | Race (home) |
| `/live` | `app/live/` | Live race |
| `/reveal/[id]` | `app/reveal/[id]/` | Reveal card |
| `/verify/[id]` | `app/verify/[id]/` | Verify panel |
| `/fortune` | `app/fortune/` | Buy a fortune |
| `/fortune/[id]` | `app/fortune/[id]/` | Sealed fortune cookie |
| `/ghost` | `app/ghost/` | Ghost profile |
| `/ledger` | `app/ledger/` | Ledger |
| `/onboarding` | `app/onboarding/` | Get started |

Each screen owns one folder, so screen work never touches another screen's files. The bottom tab bar in `components/Nav.tsx` lists the static screens; the `[id]` screens are reached from links.

## Folder map

- `app/`: routes, `layout.tsx` (viewport, wordmark, nav), `globals.css` (Tailwind theme tokens: ghost, player, win, fail).
- `components/`: shared UI. `Nav.tsx` is the only shared navigation.
- `lib/env.ts`: typed `NEXT_PUBLIC_*` access with defaults.
- `lib/api.ts`, `lib/api.types.ts`: client for `docs/contracts/api.md`. Stubs throw until the API issue lands.
- `lib/mirror.ts`: Mirror Node reader. Stubs.
- `lib/ens.ts`: ENS reads for the ghost name. Stubs.
- `lib/wallet.ts`: HashPack / WalletConnect session. Stubs.

## How to add a module

- New screen: create `app/<route>/page.tsx` (plus `app/<route>/[id]/` for dynamic routes). Add a tab in `components/Nav.tsx` only if it is a top-level screen.
- New component: add `components/<Name>.tsx` with a named export, `'use client'` only when it uses hooks or browser APIs.
- New library code: fill the matching `lib/*.ts` stub; keep its exported signature. Add a `*.test.ts` beside it.
- Colors: use the tokens in `globals.css` (`text-ghost`, `text-player`, `text-win`, `text-fail`). Green and red are for Verify only.
