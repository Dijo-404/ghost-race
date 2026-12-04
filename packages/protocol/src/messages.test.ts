import { describe, expect, it } from 'vitest'
import { decodeMirrorMessage, encodeMessage, parseMessage } from './messages.js'
import type { Message } from './types.js'

const hex = (unit: string) => unit.repeat(64 / unit.length)
const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o))
const parse = (o: unknown) => parseMessage(enc(o))

const RACE_ID = 'r-2026-12-05T10:05Z'
const FORTUNE_ID = 'f-1a2b3c4d'
const TX = '0.0.123456@1764929110.000000000'
const SWAP_TX = `0x${hex('ab')}`
const RACE_PLAN = { dir: 'DOWN', pUp: 0.38, sizeUsd: 5, maxSlipBps: 50 }
const FORTUNE_PLAN = {
  asset: 'ETH',
  cmp: 'lt',
  threshold: '3400.00',
  deadline: '2026-12-06T10:07:31Z',
  text: 'ETH closes under 3400',
}

const RACE_COMMIT = {
  v: 1,
  type: 'commit',
  game: 'race',
  id: RACE_ID,
  ghost: 'moth.parent.eth',
  commitment: hex('9f2c'),
  opensAt: '2026-12-05T10:05:00Z',
  closesAt: '2026-12-05T10:10:00Z',
}
const FORTUNE_COMMIT = {
  v: 1,
  type: 'commit',
  game: 'fortune',
  id: FORTUNE_ID,
  ghost: 'moth.parent.eth',
  commitment: hex('c41d'),
  opensAt: '2026-12-05T10:07:31Z',
  closesAt: '2026-12-06T10:07:31Z',
}
const RACE_REVEAL = {
  v: 1,
  type: 'reveal',
  game: 'race',
  id: RACE_ID,
  plan: RACE_PLAN,
  salt: hex('a71e'),
  swapTx: SWAP_TX,
  swapError: null,
}
const FORTUNE_REVEAL = {
  v: 1,
  type: 'reveal',
  game: 'fortune',
  id: FORTUNE_ID,
  plan: FORTUNE_PLAN,
  salt: hex('b2c3'),
}
const RACE_QUOTE = {
  v: 1,
  type: 'quote',
  id: RACE_ID,
  phase: 'open',
  chainId: 1,
  tokenIn: 'WETH',
  tokenOut: 'USDC',
  amountIn: '1000000000000000000',
  amountOut: '3412550000',
  quoteId: 'q-1',
  requestedAt: '2026-12-05T10:05:00Z',
}
const FORTUNE_QUOTE = { ...RACE_QUOTE, id: FORTUNE_ID, phase: 'close' }
const PICK = { v: 1, type: 'pick', id: RACE_ID, player: '0.0.123456', choice: 'UP', paymentTx: TX }
const RACE_RESULT = {
  v: 1,
  type: 'result',
  id: RACE_ID,
  status: 'ok',
  moveBps: -12,
  flat: false,
  ghostDir: 'DOWN',
  ghostCorrect: true,
  brier: 0.1444,
}
const VOID_RESULT = { v: 1, type: 'result', id: 'r-2026-12-05T10:15Z', status: 'void', reason: 'quote_unavailable' }
const FORTUNE_RESULT = { v: 1, type: 'result', id: FORTUNE_ID, status: 'ok', hit: true, price: '3380.12' }
const SETTLE = {
  v: 1,
  type: 'settle',
  id: RACE_ID,
  player: '0.0.123456',
  outcome: 'player_beats_ghost',
  refundTx: '0.0.789@1764929500.000000000',
}
const LEDGER = {
  v: 1,
  type: 'ledger',
  kind: 'revenue',
  source: 'entry',
  amount: '50000000',
  unit: 'tinybar',
  payer: '0.0.123456',
  tx: TX,
  ref: RACE_ID,
}

const VALID: [string, Message][] = [
  ['race commit', RACE_COMMIT as Message],
  ['fortune commit', FORTUNE_COMMIT as Message],
  ['race reveal', RACE_REVEAL as Message],
  ['race reveal without game', { ...RACE_REVEAL, game: undefined, swapTx: null, swapError: 'timeout' } as Message],
  ['fortune reveal', FORTUNE_REVEAL as Message],
  ['race quote open', RACE_QUOTE as Message],
  ['race quote close', { ...RACE_QUOTE, phase: 'close' } as Message],
  ['fortune quote', FORTUNE_QUOTE as Message],
  ['pick', PICK as Message],
  ['race result ok', RACE_RESULT as Message],
  ['race result void', VOID_RESULT as Message],
  ['fortune result ok', FORTUNE_RESULT as Message],
  ['fortune result void', { ...VOID_RESULT, id: FORTUNE_ID, reason: 'missing_reveal' } as Message],
  ['settle', SETTLE as Message],
  ['settle tie', { ...SETTLE, outcome: 'tie', refundTx: null } as Message],
  ['settle void', { ...SETTLE, outcome: 'void' } as unknown as Message],
  ['commit timestamp with milliseconds', { ...RACE_COMMIT, opensAt: '2026-12-05T10:05:00.123Z' } as Message],
  ['ledger revenue', LEDGER as Message],
  ['ledger cost with payee', { ...LEDGER, kind: 'cost', source: 'hcs', payee: '0.0.42', payer: undefined } as Message],
  ['ledger gas in wei', { ...LEDGER, kind: 'cost', source: 'gas', unit: 'wei', amount: '21000000000000' } as Message],
]

const BAD: [string, unknown, string][] = [
  ['v 2', { ...RACE_COMMIT, v: 2 }, 'v: must be 1'],
  ['unknown type', { ...RACE_COMMIT, type: 'bogus' }, 'type: must be one of'],
  ['race commit with fortune id', { ...RACE_COMMIT, id: FORTUNE_ID }, 'id: must be r-YYYY'],
  ['race id minutes not /5', { ...RACE_COMMIT, id: 'r-2026-12-05T10:07Z' }, 'id: must be r-YYYY'],
  ['race id impossible date', { ...RACE_COMMIT, id: 'r-2026-02-30T10:05Z' }, 'id: must be r-YYYY'],
  ['race id uppercase hex', { ...RACE_COMMIT, commitment: hex('9F2C') }, 'commitment: must be 64 lowercase hex'],
  ['commit timestamp without Z', { ...RACE_COMMIT, opensAt: '2026-12-05T10:05:00' }, 'opensAt: must be an ISO 8601 UTC time'],
  ['commit timestamp impossible', { ...RACE_COMMIT, closesAt: '2026-02-30T10:10:00Z' }, 'closesAt: must be an ISO'],
  ['commit unknown game', { ...RACE_COMMIT, game: 'other' }, 'game: must be race or fortune'],
  ['fortune id bad hex', { ...FORTUNE_COMMIT, id: 'f-1A2B3C4D' }, 'id: must be f- followed by 8'],
  ['reveal salt short', { ...RACE_REVEAL, salt: hex('a71e').slice(2) }, 'salt: must be 64 lowercase hex'],
  ['reveal plan extra key', { ...RACE_REVEAL, plan: { ...RACE_PLAN, extra: 1 } }, 'plan.extra: unknown field'],
  ['reveal fortune with race id', { ...FORTUNE_REVEAL, id: RACE_ID }, 'id: must be f- followed'],
  ['reveal race with fortune id', { ...RACE_REVEAL, id: FORTUNE_ID }, 'id: must be r-YYYY'],
  ['reveal swapTx dash form', { ...RACE_REVEAL, swapTx: '0x' + 'z'.repeat(64) }, 'swapTx: must be 0x'],
  ['plan maxSlipBps 101', { ...RACE_REVEAL, plan: { ...RACE_PLAN, maxSlipBps: 101 } }, 'plan.maxSlipBps: must be an integer in [0, 100]'],
  ['plan maxSlipBps fractional', { ...RACE_REVEAL, plan: { ...RACE_PLAN, maxSlipBps: 1.5 } }, 'plan.maxSlipBps: must be an integer'],
  ['plan pUp 1.2', { ...RACE_REVEAL, plan: { ...RACE_PLAN, pUp: 1.2 } }, 'plan.pUp: must be in'],
  ['plan pUp five decimals', { ...RACE_REVEAL, plan: { ...RACE_PLAN, pUp: 0.12345 } }, 'plan.pUp: must have at most 4 decimals'],
  ['plan sizeUsd 1e20', { ...RACE_REVEAL, plan: { ...RACE_PLAN, sizeUsd: 1e20 } }, 'plan.sizeUsd: must be a number below 1e15'],
  ['plan dir invalid', { ...RACE_REVEAL, plan: { ...RACE_PLAN, dir: 'SIDEWAYS' } }, 'plan.dir: must be one of'],
  ['fortune plan cmp invalid', { ...FORTUNE_REVEAL, plan: { ...FORTUNE_PLAN, cmp: 'eq' } }, 'plan.cmp: must be one of'],
  ['fortune plan threshold number', { ...FORTUNE_REVEAL, plan: { ...FORTUNE_PLAN, threshold: 3400 } }, 'plan.threshold: must be a decimal string'],
  ['quote fortune open', { ...FORTUNE_QUOTE, phase: 'open' }, 'phase: must be one of close'],
  ['quote amountIn as number', { ...RACE_QUOTE, amountIn: 1e18 }, 'amountIn: must be a digit string'],
  ['quote unknown phase', { ...RACE_QUOTE, phase: 'mid' }, 'phase: must be one of open, close'],
  ['pick dash tx id', { ...PICK, paymentTx: '0.0.123456@1764929110-000000000' }, 'paymentTx: must be a transaction id'],
  ['pick bad choice', { ...PICK, choice: 'FLAT' }, 'choice: must be one of UP, DOWN'],
  ['result moveBps fractional', { ...RACE_RESULT, moveBps: 1.5 }, 'moveBps: must be an integer'],
  ['result brier above 1', { ...RACE_RESULT, brier: 1.5 }, 'brier: must be in [0, 1]'],
  ['result brier five decimals', { ...RACE_RESULT, brier: 0.12345 }, 'brier: must have at most 4 decimals'],
  ['result fortune price text', { ...FORTUNE_RESULT, price: 'abc' }, 'price: must be a decimal string'],
  ['result void bad reason', { ...VOID_RESULT, reason: 'bogus' }, 'reason: must be one of'],
  ['settle void without refund', { ...SETTLE, outcome: 'void', refundTx: null }, 'refundTx: must be a transaction id'],
  ['settle bogus outcome', { ...SETTLE, outcome: 'draw' }, 'outcome: must be one of player_beats_ghost, tie, ghost_wins, both_lose, void'],
  ['settle refund on tie', { ...SETTLE, outcome: 'tie' }, 'refundTx: must be null unless outcome is player_beats_ghost or void'],
  ['commit timestamp with microseconds', { ...RACE_COMMIT, opensAt: '2026-12-05T10:05:00.123456Z' }, 'opensAt: must be an ISO 8601 UTC time'],
  ['settle no refund on win', { ...SETTLE, refundTx: null }, 'refundTx: must be a transaction id'],
  ['ledger wei from entry', { ...LEDGER, unit: 'wei' }, 'unit: must be tinybar unless source is gas'],
  ['ledger tinybar from gas', { ...LEDGER, source: 'gas', unit: 'tinybar' }, 'unit: must be wei when source is gas'],
  ['ledger payee on revenue', { ...LEDGER, payee: '0.0.42' }, 'payee: only allowed when kind is cost'],
  ['ledger amount decimal', { ...LEDGER, amount: '0.5' }, 'amount: must be a digit string'],
]

function sized(bytes: number): Message {
  const base = { ...RACE_REVEAL, swapError: '' }
  return { ...base, swapError: 'x'.repeat(bytes - enc(base).length) } as Message
}

describe('valid messages', () => {
  it.each(VALID)('%s parses', (_, m) => {
    const r = parse(m)
    expect(r.ok).toBe(true)
  })

  it.each(VALID)('%s round-trips through encode and parse', (_, m) => {
    expect(parseMessage(encodeMessage(m))).toEqual({ ok: true, message: m })
  })

  it('ignores unknown top-level fields and drops them from the result', () => {
    const r = parse({ ...RACE_COMMIT, x: 1 })
    expect(r).toEqual({ ok: true, message: RACE_COMMIT })
    expect(r.ok && 'x' in r.message).toBe(false)
  })

  it('keeps ledger payee for a cost entry', () => {
    const r = parse({ ...LEDGER, kind: 'cost', source: 'hcs', payee: '0.0.42', payer: undefined })
    expect(r.ok && r.message).toMatchObject({ kind: 'cost', payee: '0.0.42' })
  })

  it('keeps a race reveal without game absent from the result', () => {
    const r = parse({ ...RACE_REVEAL, game: undefined })
    expect(r.ok && 'game' in r.message).toBe(false)
  })
})

describe('invalid messages', () => {
  it.each(BAD)('%s is rejected', (_, obj, reason) => {
    const r = parse(obj)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain(reason)
    expect(() => encodeMessage(obj as Message)).toThrow(reason)
  })

  it('rejects a non-object body', () => {
    expect(parse([1, 2])).toEqual({ ok: false, reason: 'message: must be an object' })
    expect(parse(null)).toEqual({ ok: false, reason: 'message: must be an object' })
  })

  it('rejects invalid UTF-8 and invalid JSON', () => {
    expect(parseMessage(new Uint8Array([0xff, 0xfe]))).toEqual({ ok: false, reason: 'message: must be UTF-8 JSON' })
    expect(parseMessage(new TextEncoder().encode('{"v":1'))).toEqual({ ok: false, reason: 'message: must be UTF-8 JSON' })
  })
})

describe('size limit', () => {
  it('accepts a message of exactly 1024 bytes', () => {
    const m = sized(1024)
    expect(encodeMessage(m).length).toBe(1024)
    expect(parseMessage(encodeMessage(m)).ok).toBe(true)
  })

  it('rejects a 1025-byte message with a reason naming 1024', () => {
    const bytes = enc(sized(1025))
    expect(bytes.length).toBe(1025)
    const r = parseMessage(bytes)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('1024')
    expect(() => encodeMessage(sized(1025))).toThrow('1024')
  })
})

describe('decodeMirrorMessage', () => {
  it('returns the bytes of the base64 text', () => {
    expect(decodeMirrorMessage(btoa('{"v":1}'))).toEqual(new TextEncoder().encode('{"v":1}'))
  })

  it('throws on invalid base64', () => {
    expect(() => decodeMirrorMessage('not-base64!')).toThrow()
  })
})
