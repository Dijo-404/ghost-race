import { describe, expect, it } from 'vitest'
import { encodeMessage } from '@ghost/protocol/messages'
import type { Choice, Message, RaceId, VoidReason } from '@ghost/protocol/types'
import type { PicksRow, RoundsRow } from '@ghost/store'
import { GhostError } from './ghostclient.js'
import { createLogger } from './log.js'
import { createRounds, type RoundDeps } from './rounds.js'
import { scorePoll, type ResultStore } from './jobs/results.js'
import { buildRaceResult, buildVoidResult, isFlat, moveBps } from './scoring.js'

const ID = 'r-2026-12-05T10:05Z' as RaceId
const CLOSE = new Date('2026-12-05T10:10:00Z')
const CLOSE_SECONDS = CLOSE.getTime() / 1000
const TX = '0.0.9@1764929500.000000000'
const at = (seconds: number) => new Date(CLOSE.getTime() + seconds * 1000)
// A healthy commit is stamped 0.5 s before openAt (10:05:00Z); rounds.ts voids one stamped at or after it.
const COMMIT_OK = { consensusTimestamp: '1796465099.500000000' }
// Same shape as services/api/src/indexer/apply.ts quoteValue.
const quote = (price: string) => ({ price, quoteId: 'q1', ref: '0.0.1-1-1' })

function round(over: Partial<RoundsRow> = {}): RoundsRow {
  return {
    id: ID,
    opens_at: at(-300),
    closes_at: CLOSE,
    status: 'sealed',
    commit_seq: null,
    commit_ts: null,
    open_quote: quote('2000'),
    close_quote: quote('2001'),
    move_bps: null,
    ghost_dir: null,
    ghost_pup: null,
    brier: null,
    result: null,
    void_reason: null,
    reveal_seq: '77',
    result_seq: null,
    result_ts: null,
    plan: { dir: 'DOWN', pUp: 0.38, sizeUsd: 5, maxSlipBps: 50 },
    swap_tx: null,
    swap_error: null,
    ...over,
  }
}

function pick(n: number, choice: Choice, over: Partial<PicksRow> = {}): PicksRow {
  return {
    id: String(n),
    round_id: ID,
    player_account: `0.0.${100 + n}`,
    choice,
    payment_tx: `pay-${n}`,
    paid_at: null,
    hcs_ts: null,
    created_at: at(-120),
    hcs_seq: '1',
    outcome: null,
    refund_tx: null,
    ledger_seq: null,
    ...over,
  }
}

type Refund = { roundId: string; account: string; amountTinybar: string; reason: string }

function harness(
  rounds: RoundsRow[],
  picks: PicksRow[],
  opts: {
    failRefund?: number
    nullTs?: boolean
    failPublishCall?: number
    kv?: Map<string, unknown>
    published?: Message[]
    revealTs?: string | null
  } = {},
) {
  const kv = opts.kv ?? new Map<string, unknown>()
  const published = opts.published ?? []
  const refunds: Refund[] = []
  const warnings: string[] = []
  const revealTs = opts.revealTs === undefined ? `${CLOSE_SECONDS + 60}.000000000` : opts.revealTs
  let refundDown = opts.failRefund ?? 0
  let publishCalls = 0
  let failAt = opts.failPublishCall ?? -1

  const store: ResultStore = {
    async closedUnscored(now) {
      return rounds.filter(
        (r) =>
          r.closes_at.getTime() <= now.getTime() &&
          !kv.has(`scored:${r.id}`),
      )
    },
    async unrowedRefunds() {
      return [...kv.keys()]
        .filter((k) => k.startsWith('refund-needed:'))
        .map((k) => k.slice('refund-needed:'.length))
        .filter((id) => !rounds.some((r) => r.id === id))
    },
    async unposted() {
      return picks.filter((p) => p.hcs_seq === null && p.outcome === null && p.refund_tx === null)
    },
    async picks(roundId) {
      return picks.filter((p) => p.round_id === roundId)
    },
    async refundOwed() {
      return picks.filter((p) => p.refund_tx === null && (p.outcome === 'player_beats_ghost' || p.outcome === 'void'))
    },
    async setOutcome(id, outcome, refundTx) {
      const row = picks.find((p) => p.id === id)
      if (!row) throw new Error(`no pick ${id}`)
      row.outcome = outcome
      row.refund_tx = refundTx ?? row.refund_tx
    },
    async getKv<T>(key: string) {
      return (kv.get(key) ?? null) as T | null
    },
    async setKv(key, value) {
      kv.set(key, value)
    },
    async claim(key, value) {
      if (kv.has(key)) return { inserted: false, value: kv.get(key) as 'publish' | 'late' }
      kv.set(key, value)
      return { inserted: true, value }
    },
  }

  let now = CLOSE
  const deps = {
    store,
    hcs: {
      async publish(_topic: 'rounds', message: Message) {
        encodeMessage(message)
        const call = publishCalls++
        if (call === failAt) throw new Error('hcs down')
        published.push(message)
        return { sequence: published.length, consensusTimestamp: opts.nullTs ? null : '1.000000000' }
      },
    },
    ghost: {
      async refund(input: Refund) {
        refunds.push(input)
        if (refundDown > 0) {
          refundDown -= 1
          throw new Error('ghost down')
        }
        return { tx: TX }
      },
    },
    revealAt: async () => revealTs,
    entryFeeTinybar: '50000000',
    clock: () => now,
    log: { warn: (msg: string) => warnings.push(msg), error: () => {} },
  }

  return {
    published,
    refunds,
    kv,
    warnings,
    failNextRefund: (n: number) => {
      refundDown = n
    },
    failPublishCall: (n: number) => {
      failAt = publishCalls + n
    },
    poll: (when: Date) => {
      now = when
      return scorePoll(deps)
    },
  }
}

describe('moveBps and the flat band', () => {
  it('treats 3 bps as flat and 4 bps as a move', () => {
    expect(moveBps('1000', '1000.3')).toBe(3)
    expect(isFlat(moveBps('1000', '1000.3'))).toBe(true)
    expect(moveBps('1000', '1000.4')).toBe(4)
    expect(isFlat(moveBps('1000', '1000.4'))).toBe(false)
    expect(moveBps('1000', '999.6')).toBe(-4)
    expect(isFlat(moveBps('1000', '999.7'))).toBe(true)
  })

  it('rounds half away from zero', () => {
    expect(moveBps('2', '2.0001')).toBe(1)
    expect(moveBps('2', '1.9999')).toBe(-1)
  })
})

describe('buildRaceResult', () => {
  const cases: Array<[dir: 'UP' | 'DOWN' | 'FLAT', close: string, choice: Choice, outcome: string]> = [
    ['DOWN', '2001', 'UP', 'player_beats_ghost'],
    ['DOWN', '2001', 'DOWN', 'both_lose'],
    ['UP', '2001', 'UP', 'tie'],
    ['UP', '2001', 'DOWN', 'ghost_wins'],
    ['FLAT', '2000.6', 'UP', 'ghost_wins'],
    ['FLAT', '2000.6', 'DOWN', 'ghost_wins'],
    ['FLAT', '2000.8', 'UP', 'player_beats_ghost'],
    ['FLAT', '2000.8', 'DOWN', 'both_lose'],
  ]

  it.each(cases)('ghost %s, close %s, player %s gives %s', (dir, close, choice, outcome) => {
    const { settles } = buildRaceResult({
      id: ID,
      openPrice: '2000',
      closePrice: close,
      dir,
      pUp: 0.55,
      picks: [{ player: '0.0.1', choice }],
    })
    expect(settles).toEqual([{ v: 1, type: 'settle', id: ID, player: '0.0.1', outcome, refundTx: null }])
  })

  it('reports the move, flat flag, ghost side and rounded brier', () => {
    const { result } = buildRaceResult({
      id: ID,
      openPrice: '2000',
      closePrice: '2001',
      dir: 'DOWN',
      pUp: 0.38,
      picks: [],
    })
    expect(result).toEqual({
      v: 1,
      type: 'result',
      id: ID,
      status: 'ok',
      moveBps: 5,
      flat: false,
      ghostDir: 'DOWN',
      ghostCorrect: false,
      brier: 0.3844,
    })
  })
})

describe('buildVoidResult', () => {
  const reasons: VoidReason[] = ['quote_unavailable', 'duplicate_commit', 'ghost_paused', 'missing_reveal']

  it.each(reasons)('void %s gives one void settle per pick with no refund tx', (reason) => {
    const { result, settles } = buildVoidResult({
      id: ID,
      reason,
      picks: [
        { player: '0.0.1', choice: 'UP' },
        { player: '0.0.2', choice: 'DOWN' },
      ],
    })
    expect(result).toEqual({ v: 1, type: 'result', id: ID, status: 'void', reason })
    expect(settles.map((s) => [s.player, s.outcome, s.refundTx])).toEqual([
      ['0.0.1', 'void', null],
      ['0.0.2', 'void', null],
    ])
  })
})

// Real rounds.ts with a fake ghost and quote, writing into the kv map and HCS list that scorePoll reads.
function scheduler(
  kv: Map<string, unknown>,
  published: Message[],
  opts: { commit?: () => Promise<unknown>; quote?: () => Promise<unknown> } = {},
) {
  let now = CLOSE
  const rounds = createRounds({
    kv: {
      get: async <T>(key: string) => (kv.has(key) ? (kv.get(key) as T) : null),
      set: async (key, value) => {
        kv.set(key, value)
      },
    },
    ghost: { commit: opts.commit ?? (async () => COMMIT_OK), reveal: async () => ({}) } as unknown as RoundDeps['ghost'],
    uniswap: { quote: opts.quote ?? (async () => ({})) } as unknown as RoundDeps['uniswap'],
    hcs: {
      publish: async (_topic: string, message: Message) => {
        published.push(message)
        return { sequence: published.length, consensusTimestamp: '1.0' }
      },
    } as unknown as RoundDeps['hcs'],
    clock: () => now,
    log: createLogger(() => {}),
    chainId: 1,
  })
  return {
    async tickAt(when: string) {
      now = new Date(when)
      await rounds.tick()
      await rounds.idle()
    },
  }
}

describe('scorePoll', () => {
  it('publishes one void result for a quote failure flagged by rounds.ts, and refunds once', async () => {
    const kv = new Map<string, unknown>()
    const published: Message[] = []
    const sched = scheduler(kv, published, { quote: () => Promise.reject(new Error('NO_ROUTE')) })
    await sched.tickAt('2026-12-05T10:04:00Z')
    await sched.tickAt('2026-12-05T10:05:00Z')
    expect(kv.get(`refund-needed:${ID}`)).toEqual({ reason: 'quote_unavailable' })
    expect(kv.has(`scored:${ID}`)).toBe(false)
    // The same run also voids the earlier round, so only this round's messages count.
    expect(published.filter((m) => m.type === 'result' && m.id === ID)).toEqual([])

    const h = harness([round()], [pick(1, 'UP'), pick(2, 'DOWN')], { kv, published })
    for (const seconds of [60, 70, 80, 90, 100]) await h.poll(at(seconds))
    expect(published.filter((m) => m.type === 'result' && m.id === ID)).toEqual([
      { v: 1, type: 'result', id: ID, status: 'void', reason: 'quote_unavailable' },
    ])
    const settled = published.filter((m) => m.type === 'settle') as Array<{ player: string; outcome: string; refundTx: string }>
    expect(settled.map((m) => [m.player, m.outcome, m.refundTx])).toEqual([
      ['0.0.101', 'void', TX],
      ['0.0.102', 'void', TX],
    ])
    expect(h.refunds.map((r) => [r.account, r.reason])).toEqual([
      ['0.0.101', 'void_round'],
      ['0.0.102', 'void_round'],
    ])
  })

  it('publishes nothing before the reveal grace ends, then a missing_reveal void refunds every pick', async () => {
    const h = harness([round({ reveal_seq: null, plan: null })], [pick(1, 'UP'), pick(2, 'DOWN')])
    await h.poll(at(599))
    expect(h.published).toEqual([])
    expect(h.refunds).toEqual([])

    await h.poll(at(600))
    expect(h.published.filter((m) => m.type === 'result')).toEqual([
      { v: 1, type: 'result', id: ID, status: 'void', reason: 'missing_reveal' },
    ])
    expect(h.refunds.map((r) => r.reason)).toEqual(['void_round', 'void_round'])
    expect(h.published.filter((m) => m.type === 'settle').map((m) => (m as { refundTx: string }).refundTx)).toEqual([
      TX,
      TX,
    ])
    await h.poll(at(601))
    expect(h.refunds).toHaveLength(2)
  })

  it('publishes a duplicate_commit void even when a reveal exists', async () => {
    const h = harness([round({ void_reason: 'duplicate_commit' })], [pick(1, 'UP'), pick(2, 'DOWN')])
    await h.poll(at(60))
    expect(h.published.filter((m) => m.type === 'result')).toEqual([
      { v: 1, type: 'result', id: ID, status: 'void', reason: 'duplicate_commit' },
    ])
    expect(h.refunds.map((r) => [r.account, r.reason])).toEqual([
      ['0.0.101', 'void_round'],
      ['0.0.102', 'void_round'],
    ])
  })

  it('an unknown refund-needed reason publishes nothing', async () => {
    const h = harness([round()], [pick(1, 'UP')], { kv: new Map([[`refund-needed:${ID}`, { reason: 'made_up' }]]) })
    await h.poll(at(60))
    expect(h.published).toEqual([])
    expect(h.refunds).toEqual([])
  })

  it('waits while the reveal exists but a quote is missing', async () => {
    const h = harness([round({ close_quote: null })], [pick(1, 'UP')])
    await h.poll(at(3600))
    expect(h.published).toEqual([])
  })

  it('reads the indexer quote shape: a price string per quote', async () => {
    const h = harness([round({ open_quote: quote('2000'), close_quote: quote('2001') })], [pick(1, 'UP')])
    await h.poll(at(60))
    expect(h.published.filter((m) => m.type === 'result')).toEqual([
      expect.objectContaining({ status: 'ok', moveBps: 5, ghostDir: 'DOWN' }),
    ])
  })

  it('gives late picks no settle and no refund', async () => {
    const h = harness([round()], [pick(1, 'UP', { outcome: 'late', hcs_seq: null }), pick(2, 'UP')])
    await h.poll(at(60))
    expect(h.published.filter((m) => m.type === 'settle').map((m) => (m as { player: string }).player)).toEqual([
      '0.0.102',
    ])
    expect(h.refunds.map((r) => r.account)).toEqual(['0.0.102'])
  })

  it('waits for a pick whose pick message is not posted yet, then settles it', async () => {
    const picks = [pick(1, 'UP'), pick(2, 'DOWN', { hcs_seq: null })]
    const h = harness([round()], picks)
    await h.poll(at(60))
    await h.poll(at(120))
    expect(h.published).toEqual([])
    expect(h.refunds).toEqual([])
    expect(picks[0]?.outcome).toBeNull()

    picks[1]!.hcs_seq = '9'
    await h.poll(at(180))
    expect(h.published.filter((m) => m.type === 'result')).toHaveLength(1)
    expect(h.refunds.map((r) => r.account)).toEqual(['0.0.101'])
  })

  it('a rejected pick does not block the other picks from settling and being refunded', async () => {
    const kv = new Map<string, unknown>([[`pick-rejected:1`, { reason: 'wrong_amount' }]])
    const h = harness([round()], [pick(1, 'UP', { hcs_seq: null }), pick(2, 'UP')], { kv })
    await h.poll(at(60))
    expect(h.published.filter((m) => m.type === 'result')).toHaveLength(1)
    expect(h.published.filter((m) => m.type === 'settle').map((m) => (m as { player: string }).player)).toEqual([
      '0.0.102',
    ])
    expect(h.refunds.map((r) => r.account)).toEqual(['0.0.102'])
    expect(h.kv.get(`scored:${ID}`)).toBe(true)
  })

  it('drops a pick still unposted after the reveal grace, then settles the rest', async () => {
    const picks = [pick(1, 'UP', { hcs_seq: null }), pick(2, 'UP')]
    const h = harness([round()], picks)
    await h.poll(at(599))
    expect(h.published).toEqual([])

    await h.poll(at(600))
    expect(h.published.filter((m) => m.type === 'result')).toHaveLength(1)
    expect(h.published.filter((m) => m.type === 'settle').map((m) => (m as { player: string }).player)).toEqual([
      '0.0.102',
    ])
    expect(h.refunds.map((r) => [r.account, r.reason])).toEqual([
      ['0.0.101', 'late_entry'],
      ['0.0.102', 'player_beats_ghost'],
    ])
    expect(picks[0]).toMatchObject({ outcome: 'late', refund_tx: TX })
    expect(h.warnings).toContain('pick unposted after reveal grace, late')
  })

  it('refunds only player_beats_ghost picks and publishes the ghost-side result', async () => {
    const h = harness([round()], [pick(1, 'UP'), pick(2, 'DOWN')])
    await h.poll(at(60))
    expect(h.published[0]).toEqual({
      v: 1,
      type: 'result',
      id: ID,
      status: 'ok',
      moveBps: 5,
      flat: false,
      ghostDir: 'DOWN',
      ghostCorrect: false,
      brier: 0.3844,
    })
    expect(h.refunds).toEqual([
      { roundId: ID, account: '0.0.101', amountTinybar: '50000000', reason: 'player_beats_ghost' },
    ])
    const settles = h.published.filter((m) => m.type === 'settle')
    expect(settles).toEqual([
      { v: 1, type: 'settle', id: ID, player: '0.0.102', outcome: 'both_lose', refundTx: null },
      { v: 1, type: 'settle', id: ID, player: '0.0.101', outcome: 'player_beats_ghost', refundTx: TX },
    ])
  })

  it('a second poll with the same state publishes and refunds nothing', async () => {
    const h = harness([round()], [pick(1, 'UP'), pick(2, 'DOWN')])
    await h.poll(at(60))
    const before = [h.published.length, h.refunds.length]
    await h.poll(at(120))
    expect([h.published.length, h.refunds.length]).toEqual(before)
  })

  it('an HCS failure mid-batch resumes without repeating the result or earlier settles', async () => {
    const picks = [pick(1, 'UP'), pick(2, 'DOWN'), pick(3, 'UP')]
    const h = harness([round({ close_quote: quote('2001'), plan: { dir: 'UP', pUp: 0.55, sizeUsd: 5, maxSlipBps: 50 } })], picks)
    // Calls: 0 result, 1 first settle, 2 second settle (fails).
    h.failPublishCall(2)
    await h.poll(at(60))
    expect(h.published.map((m) => m.type)).toEqual(['result', 'settle'])

    await h.poll(at(120))
    expect(h.published.filter((m) => m.type === 'result')).toHaveLength(1)
    expect(h.published.filter((m) => m.type === 'settle').map((m) => (m as { player: string }).player)).toEqual([
      '0.0.101',
      '0.0.102',
      '0.0.103',
    ])
    expect(picks.map((p) => p.outcome)).toEqual(['tie', 'ghost_wins', 'tie'])
  })

  it('a refund that throws leaves refund_tx null, and the next poll stores the tx', async () => {
    const picks = [pick(1, 'UP')]
    const h = harness([round()], picks)
    h.failNextRefund(1)
    await h.poll(at(60))
    expect(picks[0]?.refund_tx).toBeNull()
    expect(h.published.filter((m) => m.type === 'settle')).toEqual([])

    await h.poll(at(120))
    expect(picks[0]?.refund_tx).toBe(TX)
    expect(h.refunds).toHaveLength(2)
    expect(h.published.filter((m) => m.type === 'settle')).toEqual([
      { v: 1, type: 'settle', id: ID, player: '0.0.101', outcome: 'player_beats_ghost', refundTx: TX },
    ])
  })

  it('a null consensus timestamp counts as published and is not republished', async () => {
    const h = harness([round()], [pick(1, 'UP')], { nullTs: true })
    for (let i = 0; i < 3; i++) await h.poll(at(60 + i * 10))
    expect(h.published.filter((m) => m.type === 'result')).toHaveLength(1)
  })

  it('a reveal after the grace is not a race result: it voids as missing_reveal and refunds each pick', async () => {
    const h = harness([round()], [pick(1, 'UP'), pick(2, 'DOWN')], { revealTs: `${CLOSE_SECONDS + 700}.000000000` })
    await h.poll(at(700))
    expect(h.published.filter((m) => m.type === 'result')).toEqual([
      { v: 1, type: 'result', id: ID, status: 'void', reason: 'missing_reveal' },
    ])
    expect(h.refunds.map((r) => [r.account, r.reason])).toEqual([
      ['0.0.101', 'void_round'],
      ['0.0.102', 'void_round'],
    ])
  })

  it('a reveal at or before close is not valid: it waits for the grace, then voids', async () => {
    const h = harness([round()], [pick(1, 'UP')], { revealTs: `${CLOSE_SECONDS}.000000000` })
    await h.poll(at(60))
    expect(h.published).toEqual([])
    await h.poll(at(600))
    expect(h.published.filter((m) => m.type === 'result')).toEqual([
      { v: 1, type: 'result', id: ID, status: 'void', reason: 'missing_reveal' },
    ])
  })

  it('a reveal the mirror does not have yet publishes nothing', async () => {
    const h = harness([round()], [pick(1, 'UP')], { revealTs: null })
    await h.poll(at(60))
    expect(h.published).toEqual([])
    expect(h.refunds).toEqual([])
  })

  it('a free pick that wins is never refunded and gets no settle, since a settle needs a refund tx', async () => {
    const picks = [pick(1, 'UP', { payment_tx: 'free-abc' }), pick(2, 'DOWN')]
    const h = harness([round()], picks)
    await h.poll(at(60))
    await h.poll(at(120))
    expect(h.refunds).toEqual([])
    expect(h.published.filter((m) => m.type === 'settle').map((m) => (m as { player: string }).player)).toEqual([
      '0.0.102',
    ])
    expect(picks[0]).toMatchObject({ outcome: 'player_beats_ghost', refund_tx: null })
    expect(h.warnings).toContain('free pick has no refund, settle not published')
  })

  it('logs a player with two picks in one round', async () => {
    const h = harness([round()], [pick(1, 'UP'), pick(2, 'DOWN', { player_account: '0.0.101' })])
    await h.poll(at(60))
    expect(h.warnings).toContain('player has more than one pick in round')
  })

  it('an unposted pick that is still in flight holds the round until its seq lands', async () => {
    const kv = new Map<string, unknown>([['pick-sent:1', { hcsSeq: '9', hcsTs: null }]])
    const picks = [pick(1, 'UP', { hcs_seq: null }), pick(2, 'UP')]
    const h = harness([round()], picks, { kv })
    await h.poll(at(600))
    expect(h.published).toEqual([])
    expect(h.refunds).toEqual([])

    picks[0]!.hcs_seq = '9'
    await h.poll(at(601))
    expect(h.published.filter((m) => m.type === 'result')).toHaveLength(1)
    expect(h.refunds.map((r) => r.account)).toEqual(['0.0.101', '0.0.102'])
  })

  it('a free unposted pick past the grace is late with no refund', async () => {
    const picks = [pick(1, 'UP', { hcs_seq: null, payment_tx: 'free-abc' }), pick(2, 'UP')]
    const h = harness([round()], picks)
    await h.poll(at(600))
    expect(picks[0]).toMatchObject({ outcome: 'late', refund_tx: null })
    expect(h.refunds.map((r) => r.account)).toEqual(['0.0.102'])
  })

  it('a late refund that throws does not hold the round, and the next poll refunds the late pick once', async () => {
    const picks = [pick(1, 'UP', { hcs_seq: null }), pick(2, 'UP')]
    const h = harness([round()], picks)
    h.failNextRefund(1)
    await h.poll(at(600))
    expect(h.published.filter((m) => m.type === 'result')).toHaveLength(1)
    expect(picks[0]).toMatchObject({ outcome: null, refund_tx: null })
    expect(picks[1]).toMatchObject({ outcome: 'player_beats_ghost', refund_tx: TX })

    await h.poll(at(601))
    expect(picks[0]).toMatchObject({ outcome: 'late', refund_tx: TX })
    expect(h.refunds.map((r) => r.account)).toEqual(['0.0.101', '0.0.102', '0.0.101'])
    await h.poll(at(602))
    expect(h.refunds).toHaveLength(3)
  })
})

describe('rounds.ts to results.ts hand-off', () => {
  const kv = () => new Map<string, unknown>()
  const published = (list: Message[]) => list.filter((m) => 'id' in m && m.id === ID)

  it.each([
    ['423 GHOST_PAUSED at commit', () => Promise.reject(new GhostError(423, 'GHOST_PAUSED')), '10:04:00Z'],
    ['409 TOO_LATE on a cold start after openAt', () => Promise.reject(new GhostError(409, 'TOO_LATE')), '10:06:00Z'],
  ])('a round voided before any commit (%s) has no rounds row, one ghost_paused void, and refunds each pick once', async (_name, commit, tick) => {
    const store = kv()
    const messages: Message[] = []
    const sched = scheduler(store, messages, { commit })
    await sched.tickAt(`2026-12-05T${tick}`)
    expect(store.get(`refund-needed:${ID}`)).toEqual({ reason: 'ghost_paused' })

    const h = harness([], [pick(1, 'UP'), pick(2, 'UP')], { kv: store, published: messages })
    for (const seconds of [60, 70, 600, 700, 800]) await h.poll(at(seconds))
    expect(published(h.published).filter((m) => m.type === 'result')).toEqual([
      { v: 1, type: 'result', id: ID, status: 'void', reason: 'ghost_paused' },
    ])
    expect(h.refunds.map((r) => [r.account, r.reason])).toEqual([
      ['0.0.101', 'void_round'],
      ['0.0.102', 'void_round'],
    ])
    expect(published(h.published).filter((m) => m.type === 'settle').map((m) => [(m as { player: string }).player, (m as { refundTx: string }).refundTx])).toEqual([
      ['0.0.101', TX],
      ['0.0.102', TX],
    ])
  })

  it('a quote failure at open with no rounds row publishes one void result and refunds each pick once', async () => {
    const store = kv()
    const messages: Message[] = []
    const sched = scheduler(store, messages, { quote: () => Promise.reject(new Error('NO_ROUTE')) })
    await sched.tickAt('2026-12-05T10:04:00Z')
    await sched.tickAt('2026-12-05T10:05:00Z')
    expect(store.get(`refund-needed:${ID}`)).toEqual({ reason: 'quote_unavailable' })

    const h = harness([], [pick(1, 'UP'), pick(2, 'UP')], { kv: store, published: messages })
    for (const seconds of [60, 70, 600, 700, 800]) await h.poll(at(seconds))
    expect(published(h.published).filter((m) => m.type === 'result')).toEqual([
      { v: 1, type: 'result', id: ID, status: 'void', reason: 'quote_unavailable' },
    ])
    expect(h.refunds.map((r) => [r.account, r.reason])).toEqual([
      ['0.0.101', 'void_round'],
      ['0.0.102', 'void_round'],
    ])
  })

  it('a flag without a rounds row waits for its close and ignores ids that are not rounds', async () => {
    const store = new Map<string, unknown>([
      [`refund-needed:${ID}`, { reason: 'ghost_paused' }],
      ['refund-needed:not-a-round', { reason: 'ghost_paused' }],
    ])
    const messages: Message[] = []
    const h = harness([], [pick(1, 'UP')], { kv: store, published: messages })
    await h.poll(at(-1))
    expect(messages).toEqual([])
    await h.poll(at(60))
    expect(published(messages).filter((m) => m.type === 'result')).toHaveLength(1)
    expect(h.warnings).toContain('refund-needed key is not a round id')
  })
})
