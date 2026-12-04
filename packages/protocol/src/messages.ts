import { HCS_MAX_BYTES, MAX_SLIP_BPS_CAP } from './constants.js'
import type {
  CommitMessage,
  FortunePlan,
  GameId,
  LedgerMessage,
  Message,
  QuoteMessage,
  RaceId,
  RacePlan,
  ResultMessage,
  RevealMessage,
  SettleMessage,
} from './types.js'

export type ParseResult = { ok: true; message: Message } | { ok: false; reason: string }

type Rec = Record<string, unknown>

const DIRS = ['UP', 'DOWN', 'FLAT'] as const
const CHOICES = ['UP', 'DOWN'] as const
const OUTCOMES = ['player_beats_ghost', 'tie', 'ghost_wins', 'both_lose', 'void'] as const
const VOID_REASONS = ['quote_unavailable', 'duplicate_commit', 'ghost_paused', 'missing_reveal'] as const
const LEDGER_KINDS = ['revenue', 'cost', 'veto'] as const
const LEDGER_SOURCES = ['entry', 'fortune', 'refund', 'hcs', 'gas', 'input', 'guardrail'] as const
const TYPES = ['commit', 'reveal', 'quote', 'pick', 'result', 'settle', 'ledger'] as const

class Invalid extends Error {}

function fail(name: string, rule: string): never {
  throw new Invalid(`${name}: ${rule}`)
}

function rec(v: unknown, name: string, allowed?: readonly string[]): Rec {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail(name, 'must be an object')
  const o = v as Rec
  for (const k of Object.keys(o)) if (allowed && !allowed.includes(k)) fail(`${name}.${k}`, 'unknown field')
  return o
}

function oneOf<T extends string>(v: unknown, name: string, list: readonly T[]): T {
  if (!list.includes(v as T)) fail(name, `must be one of ${list.join(', ')}`)
  return v as T
}

function re(v: unknown, name: string, rx: RegExp, rule: string): string {
  if (typeof v !== 'string' || !rx.test(v)) fail(name, rule)
  return v as string
}

function text(v: unknown, name: string): string {
  if (typeof v !== 'string' || v.length === 0) fail(name, 'must be a non-empty string')
  return v as string
}

function isoZ(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(v) &&
    new Date(v).toISOString() === (v.includes('.') ? v : v.replace('Z', '.000Z'))
  )
}

function time(v: unknown, name: string): string {
  if (!isoZ(v)) fail(name, 'must be an ISO 8601 UTC time ending in Z')
  return v
}

function raceId(v: unknown, name: string): RaceId {
  const m = typeof v === 'string' ? /^r-(\d{4}-\d{2}-\d{2}T\d{2}:(\d{2}))Z$/.exec(v) : null
  if (!m || !isoZ(`${m[1]}:00Z`) || Number(m[2]) % 5 !== 0)
    fail(name, 'must be r-YYYY-MM-DDTHH:MMZ with minutes divisible by 5')
  return v as RaceId
}

function fortuneId(v: unknown, name: string): `f-${string}` {
  return re(v, name, /^f-[0-9a-f]{8}$/, 'must be f- followed by 8 lowercase hex') as `f-${string}`
}

function gameId(v: unknown, name: string): GameId {
  return typeof v === 'string' && v.startsWith('f-') ? fortuneId(v, name) : raceId(v, name)
}

function account(v: unknown, name: string): string {
  return re(v, name, /^0\.0\.\d+$/, 'must be an account 0.0.N')
}

function txId(v: unknown, name: string): string {
  return re(v, name, /^0\.0\.\d+@\d+\.\d{9}$/, 'must be a transaction id 0.0.N@seconds.nanos')
}

function txHash(v: unknown, name: string): string {
  return re(v, name, /^0x[0-9a-f]{64}$/, 'must be 0x followed by 64 lowercase hex')
}

function hex64(v: unknown, name: string): string {
  return re(v, name, /^[0-9a-f]{64}$/, 'must be 64 lowercase hex characters')
}

function digits(v: unknown, name: string): string {
  return re(v, name, /^\d+$/, 'must be a digit string')
}

function decimal(v: unknown, name: string): string {
  return re(v, name, /^\d+(\.\d+)?$/, 'must be a decimal string')
}

function num(v: unknown, name: string, lo: number, hi: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) >= 1e15)
    fail(name, 'must be a number below 1e15 in magnitude')
  if (Number((v as number).toFixed(4)) !== v) fail(name, 'must have at most 4 decimals')
  if ((v as number) < lo || (v as number) > hi) fail(name, `must be in [${lo}, ${hi}]`)
  return v as number
}

function int(v: unknown, name: string, lo: number, hi: number): number {
  if (!Number.isSafeInteger(v) || (v as number) < lo || (v as number) > hi)
    fail(name, `must be an integer in [${lo}, ${hi}]`)
  return v as number
}

function bool(v: unknown, name: string): boolean {
  if (typeof v !== 'boolean') fail(name, 'must be a boolean')
  return v as boolean
}

function nullable<T>(v: unknown, check: (v: unknown) => T): T | null {
  return v === null ? null : check(v)
}

function racePlan(v: unknown): RacePlan {
  const o = rec(v, 'plan', ['dir', 'pUp', 'sizeUsd', 'maxSlipBps'])
  return {
    dir: oneOf(o.dir, 'plan.dir', DIRS),
    pUp: num(o.pUp, 'plan.pUp', 0, 1),
    sizeUsd: num(o.sizeUsd, 'plan.sizeUsd', 0, Infinity),
    maxSlipBps: int(o.maxSlipBps, 'plan.maxSlipBps', 0, MAX_SLIP_BPS_CAP),
  }
}

function fortunePlan(v: unknown): FortunePlan {
  const o = rec(v, 'plan', ['asset', 'cmp', 'threshold', 'deadline', 'text'])
  return {
    asset: text(o.asset, 'plan.asset'),
    cmp: oneOf(o.cmp, 'plan.cmp', ['lt', 'gt'] as const),
    threshold: decimal(o.threshold, 'plan.threshold'),
    deadline: time(o.deadline, 'plan.deadline'),
    text: text(o.text, 'plan.text'),
  }
}

function commit(o: Rec): CommitMessage {
  const common = {
    ghost: text(o.ghost, 'ghost'),
    commitment: hex64(o.commitment, 'commitment'),
    opensAt: time(o.opensAt, 'opensAt'),
    closesAt: time(o.closesAt, 'closesAt'),
  }
  if (o.game === 'race') return { v: 1, type: 'commit', game: 'race', id: raceId(o.id, 'id'), ...common }
  if (o.game === 'fortune') return { v: 1, type: 'commit', game: 'fortune', id: fortuneId(o.id, 'id'), ...common }
  return fail('game', 'must be race or fortune')
}

function reveal(o: Rec): RevealMessage {
  if (o.game === 'fortune')
    return {
      v: 1,
      type: 'reveal',
      game: 'fortune',
      id: fortuneId(o.id, 'id'),
      plan: fortunePlan(o.plan),
      salt: hex64(o.salt, 'salt'),
    }
  if (o.game !== undefined && o.game !== 'race') fail('game', 'must be race or fortune')
  return {
    v: 1,
    type: 'reveal',
    ...(o.game === undefined ? {} : { game: 'race' as const }),
    id: raceId(o.id, 'id'),
    plan: racePlan(o.plan),
    salt: hex64(o.salt, 'salt'),
    swapTx: nullable(o.swapTx, (x) => txHash(x, 'swapTx')),
    swapError: nullable(o.swapError, (x) => text(x, 'swapError')),
  }
}

function quote(o: Rec): QuoteMessage {
  const isFortune = typeof o.id === 'string' && o.id.startsWith('f-')
  const base = {
    v: 1 as const,
    type: 'quote' as const,
    chainId: int(o.chainId, 'chainId', 1, Number.MAX_SAFE_INTEGER),
    tokenIn: text(o.tokenIn, 'tokenIn'),
    tokenOut: text(o.tokenOut, 'tokenOut'),
    amountIn: digits(o.amountIn, 'amountIn'),
    amountOut: digits(o.amountOut, 'amountOut'),
    quoteId: text(o.quoteId, 'quoteId'),
    requestedAt: time(o.requestedAt, 'requestedAt'),
  }
  if (isFortune)
    return { ...base, id: fortuneId(o.id, 'id'), phase: oneOf(o.phase, 'phase', ['close'] as const) }
  return {
    ...base,
    id: raceId(o.id, 'id'),
    phase: oneOf(o.phase, 'phase', ['open', 'close'] as const),
  }
}

function result(o: Rec): ResultMessage {
  const status = oneOf(o.status, 'status', ['ok', 'void'] as const)
  if (status === 'void')
    return {
      v: 1,
      type: 'result',
      id: gameId(o.id, 'id'),
      status,
      reason: oneOf(o.reason, 'reason', VOID_REASONS),
    }
  if (typeof o.id === 'string' && o.id.startsWith('f-'))
    return {
      v: 1,
      type: 'result',
      id: fortuneId(o.id, 'id'),
      status,
      hit: bool(o.hit, 'hit'),
      price: decimal(o.price, 'price'),
    }
  return {
    v: 1,
    type: 'result',
    id: raceId(o.id, 'id'),
    status,
    moveBps: int(o.moveBps, 'moveBps', -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
    flat: bool(o.flat, 'flat'),
    ghostDir: oneOf(o.ghostDir, 'ghostDir', DIRS),
    ghostCorrect: bool(o.ghostCorrect, 'ghostCorrect'),
    brier: num(o.brier, 'brier', 0, 1),
  }
}

function settle(o: Rec): SettleMessage {
  const outcome = oneOf(o.outcome, 'outcome', OUTCOMES)
  const refundTx =
    outcome === 'player_beats_ghost' || outcome === 'void'
      ? txId(o.refundTx, 'refundTx')
      : nullable(o.refundTx, () => fail('refundTx', 'must be null unless outcome is player_beats_ghost or void'))
  // shortcut: types.ts Outcome lacks 'void' (outside this issue's owned paths), drop the cast once that line gains it
  return {
    v: 1,
    type: 'settle',
    id: raceId(o.id, 'id'),
    player: account(o.player, 'player'),
    outcome,
    refundTx,
  } as SettleMessage
}

function ledger(o: Rec): LedgerMessage {
  const kind = oneOf(o.kind, 'kind', LEDGER_KINDS)
  const source = oneOf(o.source, 'source', LEDGER_SOURCES)
  if (source === 'gas' && o.unit !== 'wei') fail('unit', 'must be wei when source is gas')
  if (source !== 'gas' && o.unit !== 'tinybar') fail('unit', 'must be tinybar unless source is gas')
  if (o.payee !== undefined && kind !== 'cost') fail('payee', 'only allowed when kind is cost')
  return {
    v: 1,
    type: 'ledger',
    kind,
    source,
    amount: digits(o.amount, 'amount'),
    unit: source === 'gas' ? 'wei' : 'tinybar',
    ...(o.payer === undefined ? {} : { payer: account(o.payer, 'payer') }),
    ...(o.payee === undefined ? {} : { payee: text(o.payee, 'payee') }),
    ...(o.tx === undefined ? {} : { tx: txId(o.tx, 'tx') }),
    ...(o.ref === undefined ? {} : { ref: gameId(o.ref, 'ref') }),
  }
}

function check(v: unknown): Message {
  const o = rec(v, 'message')
  if (o.v !== 1) fail('v', 'must be 1')
  switch (o.type) {
    case 'commit':
      return commit(o)
    case 'reveal':
      return reveal(o)
    case 'quote':
      return quote(o)
    case 'pick':
      return {
        v: 1,
        type: 'pick',
        id: raceId(o.id, 'id'),
        player: account(o.player, 'player'),
        choice: oneOf(o.choice, 'choice', CHOICES),
        paymentTx: txId(o.paymentTx, 'paymentTx'),
      }
    case 'result':
      return result(o)
    case 'settle':
      return settle(o)
    case 'ledger':
      return ledger(o)
    default:
      return fail('type', `must be one of ${TYPES.join(', ')}`)
  }
}

export function parseMessage(bytes: Uint8Array): ParseResult {
  if (bytes.length > HCS_MAX_BYTES) return { ok: false, reason: `message: exceeds ${HCS_MAX_BYTES} bytes` }
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return { ok: false, reason: 'message: must be UTF-8 JSON' }
  }
  try {
    return { ok: true, message: check(json) }
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, reason: e.message }
    throw e
  }
}

export function encodeMessage(message: Message): Uint8Array {
  const bytes = new TextEncoder().encode(JSON.stringify(check(message)))
  if (bytes.length > HCS_MAX_BYTES) throw new Error(`message: exceeds ${HCS_MAX_BYTES} bytes`)
  return bytes
}

export function decodeMirrorMessage(base64: string): Uint8Array {
  let bin: string
  try {
    bin = atob(base64)
  } catch {
    throw new Error('base64: must be valid base64')
  }
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}
