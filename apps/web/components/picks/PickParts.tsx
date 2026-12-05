import Link from 'next/link'
import type { PlayerPick } from '../../lib/picks'
import { outcomeOf, refundHref, type Tone } from './format'

export const FOCUS = 'rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5e6ad2]'
export const LINK = `underline underline-offset-4 ${FOCUS}`

const TONE: Record<Tone, string> = {
  win: 'border-win/40 text-win',
  fail: 'border-fail/40 text-fail',
  muted: 'border-line text-muted',
}

export function OutcomePill({ outcome }: { outcome: PlayerPick['outcome'] }) {
  const { label, tone } = outcomeOf(outcome)
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs ${TONE[tone]}`}>{label}</span>
}

export function RoundLink({ roundId, className }: { roundId: string; className: string }) {
  return (
    <Link href={`/reveal/${encodeURIComponent(roundId)}`} className={className}>
      <span className="font-mono">{roundId}</span>
    </Link>
  )
}

export function VerifyLink({ roundId, className }: { roundId: string; className: string }) {
  return (
    <Link href={`/verify/${encodeURIComponent(roundId)}`} className={className}>
      Verify
    </Link>
  )
}

export function RefundCell({ refundTx }: { refundTx: string | null }) {
  if (refundTx === null) return <span className="text-muted">None</span>
  const href = refundHref(refundTx)
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="break-all font-mono text-xs">{refundTx}</span>
      {href && (
        <a href={href} target="_blank" rel="noreferrer" className={`whitespace-nowrap text-xs ${LINK}`}>
          HashScan<span className="sr-only"> (opens in a new tab)</span>
        </a>
      )}
    </span>
  )
}
