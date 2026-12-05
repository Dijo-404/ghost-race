import Link from 'next/link'
import type { PlayerPick } from '../../lib/picks'
import { StatusPill, type Tone } from '../ui/Badge'
import { NewTab } from '../ui/NewTab'
import { outcomeOf, refundHref } from './format'

export const LINK =
  'inline-flex min-h-11 items-center rounded-sm text-primary-hover underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary md:min-h-0'

const TONE: Record<ReturnType<typeof outcomeOf>['tone'], Tone> = {
  win: 'success',
  fail: 'danger',
  muted: 'neutral',
}

export function OutcomePill({ outcome }: { outcome: PlayerPick['outcome'] }) {
  const { label, tone } = outcomeOf(outcome)
  return (
    <StatusPill tone={TONE[tone]} dot={false}>
      {label}
    </StatusPill>
  )
}

export function RoundLink({ roundId, className }: { roundId: string; className: string }) {
  return (
    <Link href={`/reveal/${encodeURIComponent(roundId)}`} className={className}>
      <span className="whitespace-nowrap font-mono">{roundId}</span>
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
      <span className="break-all font-mono text-xs text-soft">{refundTx}</span>
      {href && (
        <a href={href} target="_blank" rel="noopener noreferrer" className={`whitespace-nowrap text-xs ${LINK}`}>
          HashScan
          <NewTab />
        </a>
      )}
    </span>
  )
}
