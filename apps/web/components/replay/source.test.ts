import { describe, expect, it } from 'vitest'
import type { MirrorMessage } from '@ghost/protocol/mirror'
import type { Round } from '@/lib/api.types'
import { fromMockRound, picksOf, toAmountOut } from './source'

const TX = '0.0.123456@1764929110.000000000'
const RACE = 'r-2026-12-05T10:05Z'

function message(sequence: number, body: unknown, bodyError?: string): MirrorMessage {
  return { sequence, consensusTimestamp: `1764929${sequence}.000000000`, topicId: '0.0.1002', body, bodyError }
}

const pick = (id: string) => ({ v: 1, type: 'pick', id, player: '0.0.123456', choice: 'UP', paymentTx: TX })

describe('picksOf', () => {
  it('keeps only the valid pick messages of this round', () => {
    const picks = picksOf(
      [
        message(1, pick(RACE)),
        message(2, pick('r-2026-12-05T11:00Z')),
        message(3, { v: 1, type: 'quote', id: RACE }),
        message(4, { ...pick(RACE), choice: 'SIDEWAYS' }),
        message(5, null, 'message is not base64-encoded JSON'),
      ],
      RACE,
    )
    expect(picks.map((p) => p.sequence)).toEqual([1])
    expect(picks[0]).toEqual({
      topicId: '0.0.1002',
      sequence: 1,
      consensusTimestamp: '17649291.000000000',
      url: 'https://hashscan.io/testnet/topic/0.0.1002?s=1',
    })
  })
})

describe('toAmountOut', () => {
  it('turns a six-place mock price into the exact USDC amount', () => {
    expect(toAmountOut('3412.55')).toBe('3412550000')
    expect(toAmountOut('3417.668825')).toBe('3417668825')
  })

  it('refuses a price with more than six places', () => {
    expect(() => toAmountOut('3412.1234567')).toThrow(/six places/)
    expect(() => toAmountOut('abc')).toThrow(/six places/)
  })
})

describe('fromMockRound', () => {
  it('derives the quote amounts from the mock price', () => {
    const round = {
      id: RACE,
      state: 'closed',
      opensAt: '',
      closesAt: '',
      commit: null,
      openQuote: { price: '3412.55', quoteId: 'q', ref: { topicId: '0.0.1', sequence: 1, consensusTimestamp: '1.0', url: '' } },
      closeQuote: null,
      picks: [],
      reveal: null,
      result: null,
      swap: null,
    } as unknown as Round
    expect(fromMockRound(round).openQuote).toMatchObject({ amountIn: '1000000000000000000', amountOut: '3412550000' })
  })
})
