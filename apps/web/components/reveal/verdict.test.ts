import { describe, expect, it } from 'vitest'
import { hashscanTx } from '../../lib/links'
import type { Round, RoundPick, RoundResult, SettleOutcome, VoidReason } from '../../lib/api.types'
import { headline, needsPoll, ogText, refundView, voidText, waitingText, myPick } from './verdict'

const REF = { topicId: '0.0.7001', sequence: 1, consensusTimestamp: '1764929500.000000000', url: 'u' }
const ME = '0.0.123456'
const REFUND = '0.0.G@1764929500.000000000'

function pick(over: Partial<RoundPick> = {}): RoundPick {
  return { player: ME, choice: 'UP', paymentTx: '0.0.123456@1764929110.000000000', ref: null, outcome: null, refundTx: null, ...over }
}

function round(over: Partial<Round> = {}): Round {
  return {
    id: 'r-2026-12-05T10:05Z',
    state: 'revealed',
    opensAt: '2026-12-05T10:05:00Z',
    closesAt: '2026-12-05T10:10:00Z',
    commit: REF,
    openQuote: null,
    closeQuote: null,
    picks: [pick()],
    reveal: { plan: { dir: 'DOWN', pUp: 0.38, sizeUsd: 5, maxSlipBps: 50 }, salt: 's', ref: REF },
    result: { status: 'ok', moveBps: -12, flat: false, ghostDir: 'DOWN', ghostCorrect: true, brier: 0.14, ref: REF },
    swap: null,
    ...over,
  }
}

const ok = (over: Partial<Extract<RoundResult, { status: 'ok' }>> = {}): RoundResult => ({
  status: 'ok',
  moveBps: -12,
  flat: false,
  ghostDir: 'DOWN',
  ghostCorrect: true,
  brier: 0.14,
  ref: REF,
  ...over,
})

describe('verdict strings', () => {
  const cases: [SettleOutcome, string][] = [
    ['player_beats_ghost', 'You beat the ghost!'],
    ['tie', 'Tie.'],
    ['ghost_wins', 'The ghost wins.'],
    ['both_lose', 'Both lose.'],
  ]
  it.each(cases)('maps %s to "%s"', (outcome, text) => {
    expect(headline(round({ picks: [pick({ outcome })] }), pick({ outcome }))).toBe(`Ghost: DOWN. You: UP. ${text}`)
  })

  const reasons: [VoidReason, string][] = [
    ['quote_unavailable', 'Round void: the price quote was unavailable.'],
    ['duplicate_commit', 'Round void: the ghost sealed more than one plan.'],
    ['ghost_paused', 'Round void: the ghost was paused.'],
    ['missing_reveal', 'Round void: the ghost did not reveal in time.'],
  ]
  it.each(reasons)('maps void reason %s', (reason, text) => {
    const r = round({ result: { status: 'void', reason, ref: REF } })
    expect(voidText(reason)).toBe(text)
    expect(headline(r, pick())).toBe(text)
  })

  it('says the player did not play when no pick matches', () => {
    expect(headline(round(), null)).toBe('Ghost: DOWN. You did not play this round.')
  })

  it('shows no headline before the result exists', () => {
    expect(headline(round({ result: null }), pick())).toBeNull()
  })
})

describe('pick and waiting state', () => {
  it('matches the pick by wallet account only', () => {
    expect(myPick(round(), ME)?.choice).toBe('UP')
    expect(myPick(round(), '0.0.999')).toBeNull()
    expect(myPick(round(), null)).toBeNull()
  })

  it('waits until closesAt plus the grace period has passed on the client clock', () => {
    const r = round({ result: null, reveal: null })
    const closes = Date.parse('2026-12-05T10:10:00Z')
    expect(waitingText(r, closes + 599_000)).toBe('Ghost reveal pending.')
    expect(waitingText(r, closes + 600_000)).toBe('Ghost reveal is overdue.')
    expect(waitingText(r, null)).toBe('Ghost reveal pending.')
  })

  it('says the round is being scored once the reveal exists, however late the result is', () => {
    const late = round({ result: null })
    expect(waitingText(late, Date.parse('2026-12-05T10:30:00Z'))).toBe('Scoring the round.')
  })
})

describe('refund status', () => {
  it('is settling for a beaten ghost until refundTx is set', () => {
    const p = pick({ outcome: 'player_beats_ghost' })
    expect(refundView(round({ picks: [p] }), p)).toEqual({ state: 'settling' })
    const paid = pick({ outcome: 'player_beats_ghost', refundTx: REFUND })
    expect(refundView(round({ picks: [paid] }), paid)).toEqual({ state: 'refunded', tx: REFUND })
  })

  it('refunds every matched entry on a void round', () => {
    const p = pick({ outcome: 'void' })
    const voided = round({ result: { status: 'void', reason: 'quote_unavailable', ref: REF }, picks: [p] })
    expect(refundView(voided, p)).toEqual({ state: 'settling' })
  })

  it('shows no refund for a loss, a tie or an unmatched player', () => {
    for (const outcome of ['tie', 'ghost_wins', 'both_lose', 'late'] as const) {
      const p = pick({ outcome })
      expect(refundView(round({ picks: [p] }), p)).toEqual({ state: 'none' })
    }
    expect(refundView(round(), null)).toEqual({ state: 'none' })
  })

  it('links the refund on HashScan with dashes', () => {
    expect(hashscanTx('0.0.123@1764929500.000000000')).toBe('https://hashscan.io/testnet/transaction/0.0.123-1764929500-000000000')
  })
})

describe('polling and shared image text', () => {
  it('polls until the result exists and no refund is settling', () => {
    expect(needsPoll(round({ result: null }), ME)).toBe(true)
    expect(needsPoll(round({ picks: [pick({ outcome: 'player_beats_ghost' })] }), ME)).toBe(true)
    expect(needsPoll(round(), ME)).toBe(true)
  })

  it('stops polling once the matched pick has a settled loss', () => {
    expect(needsPoll(round({ picks: [pick({ outcome: 'ghost_wins' })] }), ME)).toBe(false)
    expect(needsPoll(round({ picks: [pick({ outcome: 'both_lose' })] }), ME)).toBe(false)
  })

  it('keeps polling while the matched pick is unsettled after the result lands', () => {
    expect(needsPoll(round({ picks: [pick({ outcome: null })] }), ME)).toBe(true)
  })

  it('uses only the ghost side in the shared image, never a viewer pick', () => {
    expect(ogText(round({ result: ok() }))).toBe('Ghost: DOWN. The ghost called it.')
    expect(ogText(round({ result: ok({ ghostCorrect: false }) }))).toBe('Ghost: DOWN. The ghost missed.')
    expect(ogText(round({ result: { status: 'void', reason: 'ghost_paused', ref: REF } }))).toBe(
      'Round void: the ghost was paused.',
    )
    expect(ogText(round({ result: null, reveal: null }))).toBe('Ghost reveal pending.')
  })
})
