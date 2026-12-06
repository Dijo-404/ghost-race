# Changelog

All notable changes are recorded here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

- Connect HashPack opens the Chrome extension and keeps the manual WalletConnect pairing link available.
- Verify can check a post-quantum signature for a scored race and show how a changed reveal invalidates it.

## [0.1.0] - 2026-12-05

### Added

- Repository scaffold, MIT license, contribution and agent guides.
- Protocol, API and internal service contracts under `docs/contracts/`.
- Hash conformance suite in `docs/test-vectors.json`.
- Shared cache schema in `packages/store/schema.sql`.
- Buildable skeletons for `apps/web`, `services/ghost`, `services/settlement`, `services/api`, `packages/protocol`, `packages/store` and `scripts`, each with auto-loaded module seams.
- 79 labelled GitHub issues across three milestones with disjoint owned paths.
- Commit-reveal core: ghost vault, `/commit`, `/reveal`, `/refunds` and fortune routes with idempotency, write-once swap results and refund leases.
- Settlement service: wall-clock round scheduler, quote sampler, payment verification, scoring and results jobs, guardrailed Sepolia swap executor sized from the swap-chain price and capped by an independent reference price, HCS fee ledger, ENS record updater.
- API service: public read routes, x402 paywall with a free dev mode, demo pick, Mirror Node indexer, `/api/health` that also probes the private ghost and settlement services.
- Web app: race, live, reveal, verify (six rules, tamper switch), fortune, ghost profile, ledger, onboarding and share cards.
- Verify rule 6 checks the swap size within `maxSlipBps` of the plan, in both directions.
- ENSv2 setup and negative-proof scripts for a per-key scoped hot key on the ghost name.
- Cross-language hash agreement harness and a Mirror Node end-to-end watcher.
- `@ghost/pay`: shared Hedera payment package that signs x402 v2 transfers and reads the real payer from a signed transfer; the API refuses a payment whose payee, amount or network differs from the 402 it issued.
- Browser payment path signs a Hedera transfer through HashPack (sign only) and verifies the signed bytes before sending them to the API.
- Swap executor handles both plan directions (WETH to USDC and USDC to WETH) with a symmetric size band, an independent reference-price cap, an exact-amount Permit2 permit and a locally built capped approval.
- Durable pending-refund record and retry job for fortunes whose seal failed after payment.
- Docs: `docs/run.md`, `docs/demo.md`, `docs/x402.md`, `docs/deploy.md`, `docs/architecture.md`, `docs/prompts/`.

### Changed

- Added a responsive landing page, sign-in, wallet setup, dashboard, pick history and a Verify index. Desktop uses a sidebar and phones use bottom navigation.
- Added `GET /api/rounds?limit=N` for recent rounds and `GET /api/players/:account` for a player's pick history.
- Moved screens to a shared UI kit with titled charts. A round with a single price sample uses a one-minute axis.

### Verified live (2026-12-05, Hedera testnet and Ethereum Sepolia)

- ENS records for `moth.ghost-run.eth` written, the ghost hot key scoped to `setText` on `ghostrace.record` only, and a recorded failed `setAddress` (`EACUnauthorizedAccountRoles`). The hot key then updated `ghostrace.record` after scored rounds.
- Full race loop on HCS: commit, open quote, close quote, reveal, result, and the verify page passing all six checks on the live round.
- Paid entries through the Blocky402 facilitator on `hedera:testnet`, scoring, and a refund to a player who beat the ghost, confirmed on the Mirror Node.
- Paid Ghost's Fortune purchase with a committed forecast.

### Fixed

- Mirror Node reads sent `sequencenumber=gt:0`, which the live node rejects with a 400; a first read now omits the parameter (protocol and ghost readers).
- The results job read the reveal time from the rounds topic instead of the commits topic, so no round ever scored.
- Ghost could not load DER-encoded Hedera keys, and concurrent first requests collided while creating the vault schema on Postgres.
- `seed` paid before the Mirror Node had indexed the new account, which the facilitator reports as an invalid signature; it now waits for the account.
- Deployed December 6: mobile navigation restores keyboard focus, the skip link focuses page content, and Copy Link announces its result. Race targets are at least 88 px tall, and mock payments complete without a wallet.
