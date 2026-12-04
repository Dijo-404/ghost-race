import { describe, expect, it } from 'vitest'
import { encodeMessage } from '@ghost/protocol/messages'
import type { Choice, Message, RaceId, VoidReason } from '@ghost/protocol/types'
import type { PicksRow, RoundsRow } from '@ghost/store'
import { scorePoll, type ResultStore } from './jobs/results.js'
import { buildRaceResult, buildVoidResult, isFlat, moveBps } from './scoring.js'

const ID = 'r-2026-12-05T10:05Z' as RaceId
const CLOSE = new Date('2026-12-05T10:10:00Z')
const TX = '0.0.9@1764929500.000000000'
const at = (seconds: number) => new Date(CLOSE.getTime() + seconds * 1000)
const quote = (price: string) => ({ amountIn: '1000000000000000000', amountOut: `${Math.round(Number(price) * 1e6)}` })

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

function harness(rounds: RoundsRow[], picks: PicksRow[], opts: { failRefund?: number; nullTs?: boolean } = {}) {
  const kv = new Map<string, unknown>()
  const published: Message[] = []
  const refunds: Array<{ roundId: string; account: string; amountTinybar: string; reason: string }> = []
  let hcsDown = 0
  let refundDown = opts.failRefund ?? 0

  const store: ResultStore = {
    async closedUnscored(now) {
      return rounds.filter((r) => r.closes_at.getTime() <= now.getTime() && !kv.has(`scored:${r.id}`))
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
  }

  let now = CLOSE
  const deps = {
    store,
    hcs: {
      async publish(_topic: 'rounds', message: Message) {
        encodeMessage(message)
        if (hcsDown > 0) {
          hcsDown -= 1
          throw new Error('hcs down')
        }
        published.push(message)
        return { sequence: published.length, consensusTimestamp: opts.nullTs ? null : '1.000000000' }
      },
    },
    ghost: {
      async refund(input: { roundId: string; account: string; amountTinybar: string; reason: string }) {
        refunds.push(input)
        if (refundDown > 0) {
          refundDown -= 1
          throw new Error('ghost down')
        }
        return { tx: TX }
      },
    },
    entryFeeTinybar: '50000000',
    clock: () => now,
    log: { warn: () => {}, error: () => {} },
  }

  return {
    published,
    refunds,
    kv,
    failNextRefund: (n: number) => {
      refundDown = n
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

describe('scorePoll', () => {
  it('publishes one void result for a quote failure across five polls', async () => {
    const h = harness([round()], [pick(1, 'UP'), pick(2, 'DOWN')])
    h.kv.set(`refund-needed:${ID}`, { reason: 'quote_unavailable' })
    for (let i = 0; i < 5; i++) await h.poll(at(60))
    const results = h.published.filter((m) => m.type === 'result')
    expect(results).toEqual([{ v: 1, type: 'result', id: ID, status: 'void', reason: 'quote_unavailable' }])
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

  it('waits while the reveal exists but a quote is missing', async () => {
    const h = harness([round({ close_quote: null })], [pick(1, 'UP')])
    await h.poll(at(3600))
    expect(h.published).toEqual([])
  })

  it('gives late picks no settle and no refund', async () => {
    const h = harness(
      [round()],
      [pick(1, 'UP', { outcome: 'late' }), pick(2, 'UP')],
    )
    await h.poll(at(60))
    expect(h.published.filter((m) => m.type === 'settle').map((m) => (m as { player: string }).player)).toEqual([
      '0.0.102',
    ])
    expect(h.refunds.map((r) => r.account)).toEqual(['0.0.102'])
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

  it('an unknown refund-needed reason publishes nothing', async () => {
    const h = harness([round()], [pick(1, 'UP')])
    h.kv.set(`refund-needed:${ID}`, { reason: 'made_up' })
    await h.poll(at(60))
    expect(h.published).toEqual([])
    expect(h.refunds).toEqual([])
  })
})
