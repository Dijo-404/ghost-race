import type {
  CurrentRound,
  Fortune,
  FortuneCreated,
  GhostStats,
  Health,
  HcsRef,
  Ledger,
  LedgerEntry,
  Prices,
  Quote,
  Round,
  RoundPick,
  RoundState,
} from './api.types'
import { hashscanTopic, hashscanTx, sepoliaTx } from './links'

const ROUND_STATES: RoundState[] = ['sealed', 'entry', 'racing', 'closed', 'revealed', 'void']
const TOPICS = { commits: '0.0.7001', rounds: '0.0.7002', ledger: '0.0.7003' }
const GHOST = '0.0.7000'
export const ENTRY_FEE = '50000000'
export const FORTUNE_FEE = '25000000'
const OPEN_PRICE = '3412.55'
const PLACEHOLDER_HASH = '0x' + 'cd34'.repeat(16)
const SWAP_WIN = '0x' + 'a1'.repeat(32)
const SWAP_LOSS = '0x' + 'b2'.repeat(32)
const SWAP_TIE = '0x' + 'c3'.repeat(32)

const sec = (iso: string) => Date.parse(iso) / 1000
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z')
const plusMinute = (value: string) => iso(Date.parse(value) + 60_000)
const salt = (chunk: string) => chunk.repeat(16)
const tx = (account: string, iso: string) => `${account}@${sec(iso)}.000000000`

function hcs(topicId: string, sequence: number, iso: string): HcsRef {
  return {
    topicId,
    sequence,
    consensusTimestamp: `${sec(iso)}.000000000`,
    url: `${hashscanTopic(topicId)}?s=${sequence}`,
  }
}

function quote(price: string, sequence: number, iso: string): Quote {
  return { price, quoteId: `q-${sequence}`, ref: hcs(TOPICS.rounds, sequence, iso) }
}

// A null sequence means no pick message was posted (pending or late).
function pick(
  player: string,
  choice: RoundPick['choice'],
  sequence: number | null,
  at: string,
  outcome: RoundPick['outcome'],
  refundTx: string | null,
): RoundPick {
  return {
    player,
    choice,
    paymentTx: tx(player, at),
    ref: sequence === null ? null : hcs(TOPICS.rounds, sequence, at),
    outcome,
    refundTx,
  }
}

const SEALED: Round = {
  id: 'r-2026-12-05T11:00Z',
  state: 'sealed',
  opensAt: '2026-12-05T11:00:00Z',
  closesAt: '2026-12-05T11:05:00Z',
  commit: null,
  openQuote: null,
  closeQuote: null,
  picks: [],
  reveal: null,
  result: null,
  swap: null,
}

const ENTRY: Round = {
  id: 'r-2026-12-05T10:55Z',
  state: 'entry',
  opensAt: '2026-12-05T10:55:00Z',
  closesAt: '2026-12-05T11:00:00Z',
  commit: hcs(TOPICS.commits, 1055, '2026-12-05T10:54:00Z'),
  openQuote: quote(OPEN_PRICE, 1055, '2026-12-05T10:55:00Z'),
  closeQuote: null,
  picks: [pick('0.0.123456', 'UP', null, '2026-12-05T10:55:05Z', null, null)],
  reveal: null,
  result: null,
  swap: null,
}

const RACING: Round = {
  id: 'r-2026-12-05T10:50Z',
  state: 'racing',
  opensAt: '2026-12-05T10:50:00Z',
  closesAt: '2026-12-05T10:55:00Z',
  commit: hcs(TOPICS.commits, 1050, '2026-12-05T10:49:00Z'),
  openQuote: quote(OPEN_PRICE, 1050, '2026-12-05T10:50:00Z'),
  closeQuote: null,
  picks: [],
  reveal: null,
  result: null,
  swap: null,
}

const CLOSED: Round = {
  id: 'r-2026-12-05T10:45Z',
  state: 'closed',
  opensAt: '2026-12-05T10:45:00Z',
  closesAt: '2026-12-05T10:50:00Z',
  commit: hcs(TOPICS.commits, 1045, '2026-12-05T10:44:00Z'),
  openQuote: quote(OPEN_PRICE, 1045, '2026-12-05T10:45:00Z'),
  closeQuote: quote('3410.10', 1150, '2026-12-05T10:50:00Z'),
  picks: [pick('0.0.234567', 'DOWN', 2045, '2026-12-05T10:46:00Z', null, null)],
  reveal: null,
  result: null,
  swap: null,
}

const WIN: Round = {
  id: 'r-2026-12-05T10:40Z',
  state: 'revealed',
  opensAt: '2026-12-05T10:40:00Z',
  closesAt: '2026-12-05T10:45:00Z',
  commit: hcs(TOPICS.commits, 1040, '2026-12-05T10:39:00Z'),
  openQuote: quote(OPEN_PRICE, 1040, '2026-12-05T10:40:00Z'),
  closeQuote: quote('3419.3751', 1145, '2026-12-05T10:45:00Z'),
  picks: [
    pick('0.0.123456', 'UP', 2040, '2026-12-05T10:41:00Z', 'player_beats_ghost', tx(GHOST, '2026-12-05T10:45:30Z')),
    pick('0.0.345678', 'DOWN', 2041, '2026-12-05T10:41:30Z', 'both_lose', null),
  ],
  reveal: {
    plan: { dir: 'DOWN', pUp: 0.38, sizeUsd: 5, maxSlipBps: 50 },
    salt: salt('a71e'),
    ref: hcs(TOPICS.commits, 1046, '2026-12-05T10:46:00Z'),
  },
  result: {
    status: 'ok',
    moveBps: 20,
    flat: false,
    ghostDir: 'DOWN',
    ghostCorrect: false,
    brier: 0.3844,
    ref: hcs(TOPICS.rounds, 1047, '2026-12-05T10:46:10Z'),
  },
  swap: { tx: SWAP_WIN, error: null },
}

const LOSS: Round = {
  id: 'r-2026-12-05T10:35Z',
  state: 'revealed',
  opensAt: '2026-12-05T10:35:00Z',
  closesAt: '2026-12-05T10:40:00Z',
  commit: hcs(TOPICS.commits, 1035, '2026-12-05T10:34:00Z'),
  openQuote: quote(OPEN_PRICE, 1035, '2026-12-05T10:35:00Z'),
  closeQuote: quote('3398.8998', 1140, '2026-12-05T10:40:00Z'),
  picks: [
    pick('0.0.234567', 'UP', 2035, '2026-12-05T10:36:00Z', 'ghost_wins', null),
    pick('0.0.456789', 'DOWN', 2036, '2026-12-05T10:36:30Z', 'tie', null),
  ],
  reveal: {
    plan: { dir: 'DOWN', pUp: 0.38, sizeUsd: 5, maxSlipBps: 50 },
    salt: salt('5c0f'),
    ref: hcs(TOPICS.commits, 1041, '2026-12-05T10:41:00Z'),
  },
  result: {
    status: 'ok',
    moveBps: -40,
    flat: false,
    ghostDir: 'DOWN',
    ghostCorrect: true,
    brier: 0.1444,
    ref: hcs(TOPICS.rounds, 1042, '2026-12-05T10:41:10Z'),
  },
  swap: { tx: SWAP_LOSS, error: null },
}

const TIE: Round = {
  id: 'r-2026-12-05T10:30Z',
  state: 'revealed',
  opensAt: '2026-12-05T10:30:00Z',
  closesAt: '2026-12-05T10:35:00Z',
  commit: hcs(TOPICS.commits, 1030, '2026-12-05T10:29:00Z'),
  openQuote: quote(OPEN_PRICE, 1030, '2026-12-05T10:30:00Z'),
  closeQuote: quote('3417.668825', 1135, '2026-12-05T10:35:00Z'),
  picks: [
    pick('0.0.345678', 'UP', 2030, '2026-12-05T10:31:00Z', 'tie', null),
    pick('0.0.123456', 'DOWN', 2031, '2026-12-05T10:31:30Z', 'ghost_wins', null),
  ],
  reveal: {
    plan: { dir: 'UP', pUp: 0.7, sizeUsd: 5, maxSlipBps: 50 },
    salt: salt('9d2b'),
    ref: hcs(TOPICS.commits, 1036, '2026-12-05T10:36:00Z'),
  },
  result: {
    status: 'ok',
    moveBps: 15,
    flat: false,
    ghostDir: 'UP',
    ghostCorrect: true,
    brier: 0.09,
    ref: hcs(TOPICS.rounds, 1037, '2026-12-05T10:36:10Z'),
  },
  swap: { tx: SWAP_TIE, error: null },
}

const BOTH: Round = {
  id: 'r-2026-12-05T10:25Z',
  state: 'revealed',
  opensAt: '2026-12-05T10:25:00Z',
  closesAt: '2026-12-05T10:30:00Z',
  commit: hcs(TOPICS.commits, 1025, '2026-12-05T10:24:00Z'),
  openQuote: quote(OPEN_PRICE, 1025, '2026-12-05T10:25:00Z'),
  closeQuote: quote('3407.431175', 1130, '2026-12-05T10:30:00Z'),
  picks: [
    pick('0.0.456789', 'UP', 2025, '2026-12-05T10:26:00Z', 'both_lose', null),
    pick('0.0.567890', 'DOWN', 2026, '2026-12-05T10:26:30Z', 'player_beats_ghost', tx(GHOST, '2026-12-05T10:30:20Z')),
    pick('0.0.678901', 'UP', null, '2026-12-05T10:31:00Z', 'late', null),
  ],
  reveal: {
    plan: { dir: 'UP', pUp: 0.55, sizeUsd: 5, maxSlipBps: 50 },
    salt: salt('e8f1'),
    ref: hcs(TOPICS.commits, 1031, '2026-12-05T10:31:10Z'),
  },
  result: {
    status: 'ok',
    moveBps: -15,
    flat: false,
    ghostDir: 'UP',
    ghostCorrect: false,
    brier: 0.3025,
    ref: hcs(TOPICS.rounds, 1032, '2026-12-05T10:31:20Z'),
  },
  swap: { tx: null, error: 'no route within 50 bps slippage' },
}

const FLAT: Round = {
  id: 'r-2026-12-05T10:20Z',
  state: 'revealed',
  opensAt: '2026-12-05T10:20:00Z',
  closesAt: '2026-12-05T10:25:00Z',
  commit: hcs(TOPICS.commits, 1020, '2026-12-05T10:19:00Z'),
  openQuote: quote(OPEN_PRICE, 1020, '2026-12-05T10:20:00Z'),
  closeQuote: quote('3413.23251', 1125, '2026-12-05T10:25:00Z'),
  picks: [
    pick('0.0.123456', 'UP', 2020, '2026-12-05T10:21:00Z', 'ghost_wins', null),
    pick('0.0.234567', 'DOWN', 2021, '2026-12-05T10:21:30Z', 'ghost_wins', null),
  ],
  reveal: {
    plan: { dir: 'FLAT', pUp: 0.5, sizeUsd: 5, maxSlipBps: 50 },
    salt: salt('3b7a'),
    ref: hcs(TOPICS.commits, 1026, '2026-12-05T10:26:00Z'),
  },
  result: {
    status: 'ok',
    moveBps: 2,
    flat: true,
    ghostDir: 'FLAT',
    ghostCorrect: true,
    brier: 0.25,
    ref: hcs(TOPICS.rounds, 1027, '2026-12-05T10:26:10Z'),
  },
  swap: { tx: null, error: 'not_planned' },
}

const VOID: Round = {
  id: 'r-2026-12-05T10:15Z',
  state: 'void',
  opensAt: '2026-12-05T10:15:00Z',
  closesAt: '2026-12-05T10:20:00Z',
  commit: hcs(TOPICS.commits, 1015, '2026-12-05T10:14:00Z'),
  openQuote: quote(OPEN_PRICE, 1015, '2026-12-05T10:15:00Z'),
  closeQuote: null,
  picks: [pick('0.0.123456', 'DOWN', 2015, '2026-12-05T10:16:00Z', 'void', tx(GHOST, '2026-12-05T10:20:40Z'))],
  reveal: null,
  result: {
    status: 'void',
    reason: 'quote_unavailable',
    ref: hcs(TOPICS.rounds, 1016, '2026-12-05T10:20:30Z'),
  },
  swap: null,
}

const ROUNDS: Round[] = [SEALED, ENTRY, RACING, CLOSED, WIN, LOSS, TIE, BOTH, FLAT, VOID]

const FORTUNE_DEADLINE = '2026-12-05T10:07:31Z'
const FORTUNE_PLAN = {
  asset: 'ETH',
  cmp: 'lt' as const,
  threshold: '3400.00',
  deadline: FORTUNE_DEADLINE,
  text: 'ETH/USD closes below 3400 at the deadline',
}

// Fixed far from today so the stage does not change with the clock: sealed is 2099, cracking is 2000.
const FORTUNE_SEALED: Fortune = {
  id: 'f-1a2b3c4d',
  state: 'sealed',
  deadline: '2099-12-31T23:59:59Z',
  commit: hcs(TOPICS.commits, 3001, '2026-12-05T10:07:30Z'),
  reveal: null,
  outcome: null,
}

const FORTUNE_CRACKING: Fortune = {
  id: 'f-5e6f7a8b',
  state: 'sealed',
  deadline: '2000-01-01T00:00:00Z',
  commit: hcs(TOPICS.commits, 3011, '1999-12-31T23:00:00Z'),
  reveal: null,
  outcome: null,
}

const FORTUNE_HIT: Fortune = {
  id: 'f-2b3c4d5e',
  state: 'revealed',
  deadline: FORTUNE_DEADLINE,
  commit: hcs(TOPICS.commits, 3002, '2026-12-05T09:07:30Z'),
  reveal: {
    plan: FORTUNE_PLAN,
    salt: salt('7f3e'),
    ref: hcs(TOPICS.commits, 3003, '2026-12-05T10:07:40Z'),
  },
  outcome: {
    hit: true,
    price: '3380.12',
    closeQuote: quote('3380.12', 3004, FORTUNE_DEADLINE),
    ref: hcs(TOPICS.rounds, 3005, '2026-12-05T10:07:50Z'),
  },
}

const FORTUNE_MISS: Fortune = {
  id: 'f-3c4d5e6f',
  state: 'revealed',
  deadline: FORTUNE_DEADLINE,
  commit: hcs(TOPICS.commits, 3006, '2026-12-05T09:07:30Z'),
  reveal: {
    plan: { ...FORTUNE_PLAN, cmp: 'gt', threshold: '3500.00', text: 'ETH/USD closes above 3500 at the deadline' },
    salt: salt('c0de'),
    ref: hcs(TOPICS.commits, 3007, '2026-12-05T10:07:40Z'),
  },
  outcome: {
    hit: false,
    price: '3380.12',
    closeQuote: quote('3380.12', 3008, FORTUNE_DEADLINE),
    ref: hcs(TOPICS.rounds, 3009, '2026-12-05T10:07:50Z'),
  },
}

const FORTUNE_VOID: Fortune = {
  id: 'f-4d5e6f70',
  state: 'void',
  deadline: FORTUNE_DEADLINE,
  commit: hcs(TOPICS.commits, 3010, '2026-12-05T09:07:30Z'),
  reveal: null,
  outcome: null,
}

const FORTUNES: Fortune[] = [FORTUNE_SEALED, FORTUNE_CRACKING, FORTUNE_HIT, FORTUNE_MISS, FORTUNE_VOID]

const LEDGER_ENTRIES: LedgerEntry[] = [
  {
    sequence: 41,
    consensusTimestamp: `${sec('2026-12-05T10:40:10Z')}.000000000`,
    kind: 'revenue',
    source: 'entry',
    amountTinybar: ENTRY_FEE,
    unit: 'tinybar',
    counterparty: '0.0.123456',
    tx: tx('0.0.123456', '2026-12-05T10:40:10Z'),
    ref: WIN.id,
    isTeam: false,
    url: hashscanTx(tx('0.0.123456', '2026-12-05T10:40:10Z')),
  },
  {
    sequence: 42,
    consensusTimestamp: `${sec('2026-12-05T10:35:10Z')}.000000000`,
    kind: 'revenue',
    source: 'entry',
    amountTinybar: ENTRY_FEE,
    unit: 'tinybar',
    counterparty: '0.0.234567',
    tx: tx('0.0.234567', '2026-12-05T10:35:10Z'),
    ref: LOSS.id,
    isTeam: false,
    url: hashscanTx(tx('0.0.234567', '2026-12-05T10:35:10Z')),
  },
  {
    sequence: 43,
    consensusTimestamp: `${sec('2026-12-05T10:30:10Z')}.000000000`,
    kind: 'revenue',
    source: 'entry',
    amountTinybar: ENTRY_FEE,
    unit: 'tinybar',
    counterparty: '0.0.345678',
    tx: tx('0.0.345678', '2026-12-05T10:30:10Z'),
    ref: TIE.id,
    isTeam: false,
    url: hashscanTx(tx('0.0.345678', '2026-12-05T10:30:10Z')),
  },
  {
    sequence: 44,
    consensusTimestamp: `${sec('2026-12-05T10:25:10Z')}.000000000`,
    kind: 'revenue',
    source: 'entry',
    amountTinybar: ENTRY_FEE,
    unit: 'tinybar',
    counterparty: '0.0.456789',
    tx: tx('0.0.456789', '2026-12-05T10:25:10Z'),
    ref: BOTH.id,
    isTeam: false,
    url: hashscanTx(tx('0.0.456789', '2026-12-05T10:25:10Z')),
  },
  {
    sequence: 45,
    consensusTimestamp: `${sec('2026-12-05T10:00:10Z')}.000000000`,
    kind: 'revenue',
    source: 'fortune',
    amountTinybar: '25000000',
    unit: 'tinybar',
    counterparty: '0.0.567890',
    tx: tx('0.0.567890', '2026-12-05T10:00:10Z'),
    ref: FORTUNE_HIT.id,
    isTeam: false,
    url: hashscanTx(tx('0.0.567890', '2026-12-05T10:00:10Z')),
  },
  {
    sequence: 46,
    consensusTimestamp: `${sec('2026-12-05T10:45:30Z')}.000000000`,
    kind: 'cost',
    source: 'refund',
    amountTinybar: ENTRY_FEE,
    unit: 'tinybar',
    payee: '0.0.123456',
    counterparty: '0.0.123456',
    tx: tx(GHOST, '2026-12-05T10:45:30Z'),
    ref: WIN.id,
    isTeam: false,
    url: hashscanTx(tx(GHOST, '2026-12-05T10:45:30Z')),
  },
  {
    sequence: 47,
    consensusTimestamp: `${sec('2026-12-05T10:35:20Z')}.000000000`,
    kind: 'cost',
    source: 'hcs',
    amountTinybar: '1200000',
    unit: 'tinybar',
    payee: '0.0.3',
    counterparty: '0.0.3',
    tx: tx(GHOST, '2026-12-05T10:35:20Z'),
    ref: TIE.id,
    isTeam: false,
    url: hashscanTx(tx(GHOST, '2026-12-05T10:35:20Z')),
  },
  {
    sequence: 48,
    consensusTimestamp: `${sec('2026-12-05T10:55:20Z')}.000000000`,
    kind: 'cost',
    source: 'hcs',
    amountTinybar: '800000',
    unit: 'tinybar',
    payee: '0.0.111',
    counterparty: '0.0.111',
    tx: tx('0.0.111', '2026-12-05T10:55:20Z'),
    ref: ENTRY.id,
    isTeam: true,
    url: hashscanTx(tx('0.0.111', '2026-12-05T10:55:20Z')),
  },
  {
    sequence: 49,
    consensusTimestamp: `${sec('2026-12-05T10:41:00Z')}.000000000`,
    kind: 'cost',
    source: 'gas',
    amountTinybar: '1234500000000000',
    unit: 'wei',
    payee: '0x' + '9'.repeat(40),
    counterparty: '0x' + '9'.repeat(40),
    tx: PLACEHOLDER_HASH,
    ref: WIN.id,
    isTeam: false,
    url: sepoliaTx(PLACEHOLDER_HASH),
  },
]

// Each state's server time sits inside that state's window of its round.
function serverTimeFor(state: RoundState, round: Round): string {
  const opens = Date.parse(round.opensAt)
  const closes = Date.parse(round.closesAt)
  const at: Record<RoundState, number> = {
    sealed: opens - 30_000,
    entry: opens + 12_000,
    racing: Date.parse(plusMinute(round.opensAt)) + 60_000,
    closed: closes + 30_000,
    revealed: closes + 120_000,
    void: closes + 120_000,
  }
  return iso(at[state])
}

export function mockCurrentRound(state: RoundState = roundStateFromEnv()): CurrentRound {
  const round = ROUNDS.find((r) => r.state === state) ?? ENTRY
  return {
    id: round.id,
    state,
    opensAt: round.opensAt,
    entryClosesAt: plusMinute(round.opensAt),
    closesAt: round.closesAt,
    entryFeeTinybar: ENTRY_FEE,
    commit: round.commit,
    openQuote: round.openQuote,
    serverTime: serverTimeFor(state, round),
  }
}

export function mockPaymentRequired(resource: string, amount: string) {
  return {
    x402Version: 1,
    error: 'payment required',
    accepts: [
      {
        scheme: 'exact',
        network: 'hedera-testnet',
        asset: 'HBAR',
        payTo: GHOST,
        maxAmountRequired: amount,
        resource,
        maxTimeoutSeconds: 60,
      },
    ],
  }
}

export function mockRound(id: string): Round | undefined {
  return ROUNDS.find((r) => r.id === id)
}

export function mockFortune(id: string): Fortune | undefined {
  return FORTUNES.find((f) => f.id === id)
}

export function mockFortuneCreated(): FortuneCreated {
  return {
    id: FORTUNE_SEALED.id,
    commit: FORTUNE_SEALED.commit,
    deadline: FORTUNE_SEALED.deadline,
    feeTinybar: FORTUNE_FEE,
  }
}

export function mockGhostStats(): GhostStats {
  return {
    name: 'moth.example.eth',
    ghostAccount: GHOST,
    topics: TOPICS,
    record: { w: 2, l: 2, t: 1, n: 5, brier: 0.234, fortuneHit: '7/11', updated: '2026-12-05T10:45:00Z' },
    calibration: [
      { bin: '0.30-0.40', n: 2, upRate: 0.5 },
      { bin: '0.40-0.50', n: 0, upRate: null },
      { bin: '0.50-0.60', n: 2, upRate: 0 },
      { bin: '0.70-0.80', n: 1, upRate: 1 },
    ],
    fortune: { hit: 7, n: 11 },
  }
}

export function mockLedger(): Ledger {
  const revenue = (e: LedgerEntry) => e.kind === 'revenue' && !e.isTeam && e.unit === 'tinybar'
  const cost = (e: LedgerEntry) => e.kind === 'cost' && !e.isTeam && e.unit === 'tinybar'
  const sum = (list: LedgerEntry[]) => list.reduce((acc, e) => acc + BigInt(e.amountTinybar), 0n)
  const revenueTinybar = sum(LEDGER_ENTRIES.filter(revenue))
  const costTinybar = sum(LEDGER_ENTRIES.filter(cost))
  const gasCostWei = sum(LEDGER_ENTRIES.filter((e) => e.unit === 'wei' && !e.isTeam))
  const payers = new Set(LEDGER_ENTRIES.filter((e) => revenue(e)).map((e) => e.counterparty))
  return {
    entries: LEDGER_ENTRIES,
    totals: {
      revenueTinybar: revenueTinybar.toString(),
      costTinybar: costTinybar.toString(),
      netTinybar: (revenueTinybar - costTinybar).toString(),
      gasCostWei: gasCostWei.toString(),
      distinctOutsidePayers: payers.size,
    },
    teamAccounts: ['0.0.111', '0.0.222'],
  }
}

export function mockHealth(): Health {
  return { ok: true, version: '0.1.0', db: true, mirror: true }
}

// Samples every 15 s, ending at the mock server time so the live chart has data.
export function mockPrices(minutes = 60): Prices {
  const end = Date.parse(mockCurrentRound().serverTime)
  const count = minutes * 4
  const samples = Array.from({ length: count }, (_, i) => {
    const cents = 341255 + ((((i * 37) % 21) - 10) * 45)
    return {
      ts: iso(end - (count - 1 - i) * 15_000),
      price: (cents / 100).toFixed(2),
    }
  })
  return { pair: 'WETH/USDC', samples }
}

function roundStateFromEnv(): RoundState {
  const raw = process.env.NEXT_PUBLIC_MOCK_ROUND_STATE || 'entry'
  if (!(ROUND_STATES as string[]).includes(raw)) {
    throw new Error(`NEXT_PUBLIC_MOCK_ROUND_STATE=${raw} is not one of ${ROUND_STATES.join(', ')}.`)
  }
  return raw as RoundState
}
