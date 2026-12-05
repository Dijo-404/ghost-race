import type { Round } from '@/lib/api.types'

export type TimelineKind = 'seal' | 'open' | 'pick' | 'close' | 'reveal' | 'result'

export type TimelineEvent = { atMs: number; kind: TimelineKind; label: string }

export type PriceLine = { from: number; to: number; openAtMs: number; closeAtMs: number }

const TS = /^\d+(\.\d{1,9})?$/

export function consensusMs(ts: string): number {
  if (!TS.test(ts)) throw new Error(`Bad HCS consensus timestamp: ${ts}`)
  const [sec, frac = ''] = ts.split('.')
  return Number(sec) * 1000 + Number(frac.padEnd(9, '0').slice(0, 3))
}

export function buildTimeline(round: Round): TimelineEvent[] {
  const events: TimelineEvent[] = []
  const at = (ts: string) => consensusMs(ts)
  const reveal = round.reveal ? at(round.reveal.ref.consensusTimestamp) : null

  if (round.commit) {
    events.push({ atMs: at(round.commit.consensusTimestamp), kind: 'seal', label: 'Ghost direction sealed, hidden' })
  }
  if (round.openQuote) {
    events.push({
      atMs: at(round.openQuote.ref.consensusTimestamp),
      kind: 'open',
      label: `Open quote ${round.openQuote.price}`,
    })
  }
  for (const pick of round.picks) {
    if (pick.ref) events.push({ atMs: at(pick.ref.consensusTimestamp), kind: 'pick', label: 'Pick recorded' })
  }
  if (round.closeQuote) {
    events.push({
      atMs: at(round.closeQuote.ref.consensusTimestamp),
      kind: 'close',
      label: `Close quote ${round.closeQuote.price}`,
    })
  }
  if (reveal !== null) {
    events.push({ atMs: reveal, kind: 'reveal', label: 'Ghost direction revealed' })
  }
  if (round.result) {
    const resultAt = at(round.result.ref.consensusTimestamp)
    events.push({ atMs: resultAt, kind: 'result', label: resultLabel(round, resultAt, reveal) })
  }
  return events.sort((a, b) => a.atMs - b.atMs)
}

function resultLabel(round: Round, resultAt: number, reveal: number | null): string {
  const result = round.result
  if (!result) return ''
  if (result.status === 'void') return `Round void: ${result.reason}`
  if (reveal === null || resultAt < reveal) return 'Result published, direction hidden'
  return `Ghost called ${result.ghostDir}`
}

export function priceLine(round: Round): PriceLine | null {
  if (!round.openQuote || !round.closeQuote) return null
  const from = Number(round.openQuote.price)
  const to = Number(round.closeQuote.price)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null
  return {
    from,
    to,
    openAtMs: consensusMs(round.openQuote.ref.consensusTimestamp),
    closeAtMs: consensusMs(round.closeQuote.ref.consensusTimestamp),
  }
}

export function visibleCount(events: TimelineEvent[], atMs: number): number {
  return events.filter((e) => e.atMs <= atMs).length
}
