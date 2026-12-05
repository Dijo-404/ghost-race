import { priceOf } from '@ghost/protocol/score'
import type { Direction, HcsRef } from '@/lib/api.types'

export type TimelineKind = 'seal' | 'open' | 'pick' | 'close' | 'reveal' | 'result'

export type TimelineEvent = { atMs: number; kind: TimelineKind; label: string }

export type ReplayQuote = { amountIn: string; amountOut: string; ref: HcsRef }

export type ReplayResult =
  | { status: 'ok'; ghostDir: Direction; ref: HcsRef }
  | { status: 'void'; reason: string; ref: HcsRef }

export type ReplayInput = {
  commit: HcsRef | null
  openQuote: ReplayQuote | null
  closeQuote: ReplayQuote | null
  picks: HcsRef[]
  reveal: HcsRef | null
  result: ReplayResult | null
}

export type PriceLine = { from: string; to: string; openAtMs: number; closeAtMs: number }

const TS = /^\d+(\.\d{1,9})?$/

export function consensusMs(ts: string): number {
  if (!TS.test(ts)) throw new Error(`Bad HCS consensus timestamp: ${ts}`)
  const [sec, frac = ''] = ts.split('.')
  return Number(sec) * 1000 + Number(frac.padEnd(9, '0').slice(0, 3))
}

const at = (ref: HcsRef) => consensusMs(ref.consensusTimestamp)

// Null when the amounts are not digit strings, zero, or not exact to 12 decimals.
export function quotePrice(q: ReplayQuote): string | null {
  try {
    return priceOf(q.amountIn, q.amountOut)
  } catch {
    return null
  }
}

export function buildTimeline(input: ReplayInput): TimelineEvent[] {
  const events: TimelineEvent[] = []
  const reveal = input.reveal ? at(input.reveal) : null

  if (input.commit) {
    events.push({ atMs: at(input.commit), kind: 'seal', label: 'Ghost direction sealed, hidden' })
  }
  if (input.openQuote) {
    events.push({
      atMs: at(input.openQuote.ref),
      kind: 'open',
      label: `Open quote ${quotePrice(input.openQuote) ?? 'unavailable'}`,
    })
  }
  for (const pick of input.picks) {
    events.push({ atMs: at(pick), kind: 'pick', label: 'Pick recorded' })
  }
  if (input.closeQuote) {
    events.push({
      atMs: at(input.closeQuote.ref),
      kind: 'close',
      label: `Close quote ${quotePrice(input.closeQuote) ?? 'unavailable'}`,
    })
  }
  if (reveal !== null) {
    events.push({ atMs: reveal, kind: 'reveal', label: 'Ghost direction revealed' })
  }
  if (input.result) {
    const resultAt = at(input.result.ref)
    events.push({ atMs: resultAt, kind: 'result', label: resultLabel(input.result, resultAt, reveal) })
  }
  return events.sort((a, b) => a.atMs - b.atMs)
}

function resultLabel(result: ReplayResult, resultAt: number, reveal: number | null): string {
  if (result.status === 'void') return `Round void: ${result.reason}`
  if (reveal === null || resultAt < reveal) return 'Result published, direction hidden'
  return `Ghost called ${result.ghostDir}`
}

export function priceLine(input: ReplayInput): PriceLine | null {
  const { openQuote, closeQuote } = input
  if (!openQuote || !closeQuote) return null
  const from = quotePrice(openQuote)
  const to = quotePrice(closeQuote)
  if (from === null || to === null) return null
  return { from, to, openAtMs: at(openQuote.ref), closeAtMs: at(closeQuote.ref) }
}

export function visibleCount(events: TimelineEvent[], atMs: number): number {
  return events.filter((e) => e.atMs <= atMs).length
}

export function seek(elapsed: number, by: number, duration: number): number {
  return Math.min(duration, Math.max(0, elapsed + by))
}

export function clock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const s = String(total % 60).padStart(2, '0')
  return `${Math.floor(total / 60)}:${s}`
}
