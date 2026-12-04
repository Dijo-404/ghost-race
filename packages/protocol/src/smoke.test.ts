import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as constants from './constants.js'
import * as hash from './hash.js'
import * as messages from './messages.js'
import * as score from './score.js'
import * as stats from './stats.js'
import * as verify from './verify.js'

const vectorsPath = new URL('../../../docs/test-vectors.json', import.meta.url)

describe('constants match docs/contracts/protocol.md', () => {
  it('has the contract values', () => {
    expect(constants.ROUND_SECONDS).toBe(300)
    expect(constants.SEAL_LEAD_SECONDS).toBe(60)
    expect(constants.ENTRY_WINDOW_SECONDS).toBe(60)
    expect(constants.REVEAL_GRACE_SECONDS).toBe(600)
    expect(constants.FLAT_BAND_BPS).toBe(3)
    expect(constants.P_UP_LONG).toBe(0.55)
    expect(constants.P_UP_SHORT).toBe(0.45)
    expect(constants.MAX_SLIP_BPS_CAP).toBe(100)
    expect(constants.HCS_MAX_BYTES).toBe(1024)
    expect(constants.PAIR).toEqual({
      tokenIn: 'WETH',
      tokenOut: 'USDC',
      amountIn: '1000000000000000000',
    })
  })
})

describe('test vectors', () => {
  const doc = JSON.parse(readFileSync(vectorsPath, 'utf8')) as {
    rule: string
    vectors: { name: string; plan: unknown; salt: string; canonical: string; commitment: string }[]
    negative: { name: string; plan: unknown; salt: string; claimedCommitment: string; valid: boolean }[]
  }

  it('loads with the expected shape', () => {
    expect(doc.rule).toContain('JCS')
    expect(doc.vectors.length).toBeGreaterThan(0)
    for (const v of doc.vectors) {
      expect(v.salt).toMatch(/^[0-9a-f]{64}$/)
      expect(v.commitment).toMatch(/^[0-9a-f]{64}$/)
      expect(typeof v.canonical).toBe('string')
      expect(v.plan).toBeTypeOf('object')
    }
    expect(doc.negative.every((n) => n.valid === false)).toBe(true)
  })
})

describe('stub modules are importable', () => {
  it('exports functions', () => {
    for (const fn of [hash.canonicalize, hash.generateSalt, hash.commitmentOf]) expect(fn).toBeTypeOf('function')
    for (const fn of [score.moveBps, score.isFlat, score.sideCorrect, score.brierScore, score.outcomeFor, score.evaluateClaim])
      expect(fn).toBeTypeOf('function')
    for (const fn of [stats.computeRecord, stats.calibrationBins, stats.computeFortuneRecord]) expect(fn).toBeTypeOf('function')
    for (const fn of [messages.parseMessage, messages.encodeMessage]) expect(fn).toBeTypeOf('function')
    expect(verify.verifyRound).toBeTypeOf('function')
  })
})
