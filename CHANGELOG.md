# Changelog

All notable changes are recorded here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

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
