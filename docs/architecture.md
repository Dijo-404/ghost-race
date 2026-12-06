# Architecture

Ghost Race is three small services between the player and four external systems. Hedera's HCS topics are the source of truth: every commit, pick, quote, reveal, result, settlement and payment reference is an HCS message. The Postgres cache can be rebuilt from the Mirror Node at any time. The Mermaid diagrams below are the source for the architecture; `docs/contracts/protocol.md` and `docs/contracts/internal.md` win where they disagree with `docs/spec.md`.

## Components

| Component | Code | Job |
| --- | --- | --- |
| `ghost` | `services/ghost/src/ghost/app.py` (Python, FastAPI) | Plan, salt, commit and reveal to HCS, fortune generation, refunds, ghost vault |
| `settlement` | `services/settlement/src/main.ts` (TypeScript) | Round scheduler, Uniswap quotes, testnet swap, scoring, pick and ledger publishing, ENS record writes |
| `api` | `services/api/src/app.ts` (Express) | x402-gated pick and fortune routes, read routes, Mirror Node indexer |
| `apps/web` | `apps/web/lib/mirror.ts`, `apps/web/lib/ens.ts` (Next.js) | Race screen, fortune screen, Verify in the browser |
| `packages/protocol` | `packages/protocol/src/verify.ts`, `packages/protocol/src/mirror.ts` | Hashing (JCS), constants, `verifyRound`, the only Mirror Node reader |
| `packages/store` | `packages/store/schema.sql` | Shared Postgres cache schema and column ownership |
| Postgres cache | `packages/store/schema.sql` | `rounds`, `picks`, `fortunes`, `ledger`, `cursor`, `kv` |
| Ghost vault | `ghost` service's own database (`GHOST_DATABASE_URL`) | `secrets`: salts and plans until reveal. Never in the shared cache |

## External systems

| System | Used for |
| --- | --- |
| Hedera network | HCS topics `commits`, `rounds`, `ledger`; Mirror Node; HashScan links; HBAR accounts for x402 payments and refunds |
| Uniswap Trading API | Opening and closing WETH to USDC quotes; the testnet swap of a revealed plan |
| ENSv2 on Sepolia | `moth.<parent>.eth` (the ghost's name): topic IDs, account, x402 endpoint, and `ghostrace.record` |
| Blocky402 x402 facilitator | Verifies and settles the x402 payment on Hedera for `api` |

HashPack is the player's wallet. It is drawn as a client only; the app never runs it.

## Topics

Copied from the Topics table in `docs/contracts/protocol.md`.

| Topic | Holds | Submit key |
| --- | --- | --- |
| `commits` | `commit`, `reveal` | ghost key |
| `rounds` | `quote`, `pick`, `result`, `settle` | operator key |
| `ledger` | `ledger` | 1-of-2 threshold of ghost key and operator key |

Each topic's submit key is held by our services, so nobody else can write to it. Anyone can read all three through the Mirror Node.

## Diagram A: components and external systems

Solid arrows are writes and calls. Dashed arrows are browser reads of Mirror Node and ENS.

```mermaid
flowchart LR
    subgraph CLIENT["Player browser"]
        WEB["apps/web<br/>Next.js, Verify"]
        HP["HashPack wallet<br/>(client only)"]
    end

    subgraph OURS["Our services"]
        GHOST["ghost<br/>Python, FastAPI"]
        SETTLE["settlement<br/>TypeScript scheduler"]
        API["api<br/>Express, x402 routes, indexer"]
        PROTO["@ghost/protocol<br/>mirror reader, hashing, verify"]
        PG[("Postgres cache<br/>packages/store")]
        VAULT[("ghost vault<br/>secrets")]
    end

    subgraph HEDERA["Hedera network"]
        HCS["HCS topics<br/>commits, rounds, ledger"]
        MN["Mirror Node"]
        HS["HashScan"]
        HT["Hedera testnet<br/>HBAR accounts"]
    end

    UNI["Uniswap Trading API"]
    ENS["ENSv2 on Sepolia<br/>ghost name under the parent"]
    BLK["Blocky402<br/>x402 facilitator"]

    WEB -->|"pick and fortune calls with x402 payment"| API
    HP ---|"signs payments"| WEB

    API -->|"verify and settle payment"| BLK
    BLK -->|"settles HBAR"| HT
    API -->|"inserts picks and fortunes, indexes rounds and ledger"| PG
    API -->|"POST /fortunes, POST /refunds"| GHOST
    API -->|"reads"| PROTO

    SETTLE -->|"POST /commit, /reveal, /refunds"| GHOST
    GHOST -->|"POST /internal/swap"| SETTLE
    SETTLE -->|"quotes and testnet swap"| UNI
    SETTLE -->|"picks, kv, scoring state"| PG
    SETTLE -->|"reads payment status"| PROTO
    SETTLE -->|"setText ghostrace.record with hot key"| ENS

    GHOST -->|"salts and plans"| VAULT
    GHOST -->|"commit, reveal, fortune commit and reveal, refund cost"| HCS
    SETTLE -->|"quote, pick, result, settle, revenue, veto"| HCS

    PROTO -->|"reads"| MN
    HCS -->|"replicated to"| MN
    MN ---|"explorer links"| HS

    WEB -.->|"reads topics and messages"| MN
    WEB -.->|"resolves ghost name"| ENS
```

## Diagram B: one round, T−60 s to settle

`settlement` drives the round. `ghost` holds the plan and salt until reveal. The Verify step is in Diagram D.

[Open the round lifecycle diagram](media/round-lifecycle.svg)

```mermaid
sequenceDiagram
    participant S as settlement
    participant G as ghost
    participant U as Uniswap Trading API
    participant H as Hedera topics
    participant E as ENSv2 on Sepolia

    Note over S,G: T−60 s, seal
    S->>G: POST /commit (game race, id, opensAt, closesAt)
    G->>G: draw plan and salt, save both to ghost vault
    G->>H: commits topic: commit with commitment = sha256 of JCS(plan) and salt
    H-->>G: sequence and consensus timestamp
    G-->>S: 200 commitment, topicId, sequence

    Note over S,U: T0, open quote
    S->>U: quote 1 WETH to USDC
    U-->>S: amountOut, quoteId
    S->>H: rounds topic: quote, phase open

    Note over S,H: T0 to T0+60 s, entry window (picks in Diagram C)

    Note over S,U: T0+5 min, close quote
    S->>U: quote 1 WETH to USDC
    U-->>S: amountOut, quoteId
    S->>H: rounds topic: quote, phase close

    Note over S,G: Reveal after close
    S->>G: POST /reveal (game race, id)
    G->>S: POST /internal/swap (roundId, dir, sizeUsd, maxSlipBps)
    S->>U: testnet swap, guardrails run first
    U-->>S: swap tx hash or error
    S-->>G: swapTx, error, vetoed
    G->>H: commits topic: reveal with plan, salt, swapTx
    G-->>S: 200 reveal

    Note over S,H: Score from the two quotes only
    S->>H: rounds topic: result, moveBps as integer, flat when abs(moveBps) is 3 or less, ghostDir, ghostCorrect, brier
    S->>H: rounds topic: settle for each pick (Diagram C)
    S->>E: setText ghostrace.record with hot key
    Note over S,E: hot key is scoped to ghostrace.record. A payout-address write reverted.
```

## Diagram C: pick, refund and seal-failure hand-offs

`api` takes the entry payment and inserts a `picks` row with `hcs_seq` null. `settlement` turns each row into HCS messages. Refunds go through `ghost`, which writes the cost entry.

[Open the paid pick and refund diagram](media/paid-pick-flow.svg)

```mermaid
sequenceDiagram
    participant P as Player browser
    participant A as api
    participant F as Blocky402 facilitator
    participant DB as Postgres cache
    participant S as settlement
    participant M as Mirror Node
    participant G as ghost
    participant H as Hedera topics

    Note over P,H: Pick hand-off
    P->>A: POST /api/rounds/:id/pick (choice, player)
    A->>A: check entry window and payer’s pick status
    alt declined before payment
        A-->>P: 409 ENTRY_CLOSED, ALREADY_PICKED or PICK_IN_PROGRESS
    else eligible
        A-->>P: 402 payment requirements
        P->>A: retry with PAYMENT-SIGNATURE
        A->>F: verify and settle payment
        F-->>A: settled, paymentTx and payer
        Note over A,DB: reject replayed receipts and record paid duplicates for an operator refund
        alt payment settled after window closed
            A->>DB: save pending pick for the worker to check
            A-->>P: 409 ENTRY_CLOSED with refund hint
        else still inside entry window
            A->>DB: insert picks row, hcs_seq null
            A-->>P: 200 pick, pending
        end
    end

    loop poll picks where hcs_seq is null
        S->>DB: select pending picks
        S->>M: confirm payment settled and its consensus time
        alt settled inside entry window
            S->>H: rounds topic: pick (choice, paymentTx)
            S->>H: ledger topic: revenue entry (source entry)
            S->>DB: set hcs_seq and ledger_seq
        else settled outside entry window
            S->>DB: set outcome late
            S->>G: POST /refunds (reason late_entry)
            G->>H: ledger topic: cost entry (source refund)
            G-->>S: 200 tx
        end
    end

    Note over S,H: Refund hand-off after result
    S->>G: POST /refunds (roundId, account, amountTinybar, reason)
    Note right of G: reason is player_beats_ghost or void_round
    G->>H: ledger topic: cost entry (source refund)
    G-->>S: 200 tx, idempotent per roundId and account
    S->>DB: set outcome and refund_tx
    S->>H: rounds topic: settle (outcome, refundTx)

    Note over P,H: Fortune seal failure after payment
    P->>A: POST /api/fortunes with PAYMENT-SIGNATURE
    A->>F: verify and settle payment
    F-->>A: settled
    A->>G: POST /fortunes
    G-->>A: 503 UPSTREAM_UNAVAILABLE
    A->>G: POST /refunds (reason fortune_seal_failed)
    G->>H: ledger topic: cost entry (source refund)
    G-->>A: 200 tx
    A-->>P: 503 UPSTREAM_UNAVAILABLE
```

## Diagram D: Verify trust boundary

The six round checks run in the player’s browser. ENS provides topic IDs, and the Mirror Node supplies Hedera messages and consensus timestamps. The diagram below shows these base checks. The optional attestation route reads the evidence separately and signs a scored race after checks 1–5 pass. The browser checks the ML-DSA-65 signature against its own evidence and the pinned deployment key. [Open the verification and signature diagram](media/round-verification.svg) · [Attestation setup](deploy.md#post-quantum-round-attestations)

```mermaid
flowchart LR
    subgraph OUTSIDE["Our servers (outside the trust boundary)"]
        GHOST["ghost"]
        SETTLE["settlement"]
        API["api"]
    end

    subgraph BOUNDARY["Verify trust boundary (browser)"]
        VERIFY["apps/web Verify<br/>verifyRound from @ghost/protocol"]
    end

    subgraph TRUSTED["Trusted inputs"]
        HCS["Hedera consensus<br/>commits, rounds, ledger"]
        MN["Mirror Node"]
    end

    subgraph UNTRUSTED["Read, not trusted"]
        ENS["ENSv2 on Sepolia<br/>hedera.topics, ghostrace.record"]
    end

    GHOST -->|"submit key: commits, ledger (1-of-2)"| HCS
    SETTLE -->|"submit key: rounds, ledger (1-of-2)"| HCS
    HCS -->|"consensus messages"| MN
    SETTLE -->|"setText ghostrace.record (hot key)"| ENS

    VERIFY -.->|"reads via @ghost/protocol/mirror"| MN
    VERIFY -.->|"resolves topic IDs"| ENS
```

The ENS owner writes `hedera.topics`. The delegated hot key writes `ghostrace.record` under a per-key grant. [ENS deployment evidence](live.md#ens-name) · [Rejected payout-address write](live.md#failed-setaddr)

## Notes and open items

- `docs/spec.md` (Hedera accounts table) says the operator holds the topic submit keys. The Topics table in `docs/contracts/protocol.md` wins: `ledger` uses a 1-of-2 threshold of ghost and operator keys. Flag the spec for amendment.
- `docs/spec.md` says `ledger` is written by the settlement worker and ghost service. This matches `docs/contracts/internal.md` (Ledger writers).
- A change to a message or endpoint in this file's diagrams lands in the same PR as the contract change.
- Hedera Agent Kit is not used. The Python `hedera-agent-kit` 3.0.0 pins `hiero-sdk-python==0.1.9`, and `services/ghost` needs `>=0.3.0`, so both cannot install together. The ghost pays its fees through its own `Transferer` in `services/ghost/src/ghost/identity.py`. HCS-14 and ERC-8004 registration are not built, and the signed registration needs the ghost key on testnet (a person step, issue #70).
