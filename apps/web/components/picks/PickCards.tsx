import type { PlayerPick } from '../../lib/picks'
import { OutcomePill, RefundCell, RoundLink, VerifyLink, LINK } from './PickParts'
import { utcText } from './format'

const TOUCH = `inline-flex min-h-11 items-center ${LINK}`

export function PickCards({ picks }: { picks: PlayerPick[] }) {
  return (
    <ul aria-label="Your picks, newest first" className="space-y-3 lg:hidden">
      {picks.map((pick) => (
        <li key={`${pick.roundId}-${pick.paymentTx}`} className="space-y-3 rounded-xl border border-edge bg-surface-1 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <RoundLink roundId={pick.roundId} className={`break-all text-sm ${TOUCH}`} />
            <OutcomePill outcome={pick.outcome} />
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Choice</dt>
            <dd className="font-mono">{pick.choice}</dd>
            <dt className="text-muted">Paid</dt>
            <dd className="text-muted">{utcText(pick.paidAt)}</dd>
            <dt className="text-muted">Refund</dt>
            <dd className="min-w-0">
              <RefundCell refundTx={pick.refundTx} />
            </dd>
          </dl>
          <VerifyLink roundId={pick.roundId} className={TOUCH} />
        </li>
      ))}
    </ul>
  )
}
