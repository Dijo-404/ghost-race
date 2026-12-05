import type { PlayerPick } from '../../lib/picks'
import { OutcomePill, RefundCell, RoundLink, VerifyLink, LINK } from './PickParts'
import { utcText } from './format'

export function PickTable({ picks }: { picks: PlayerPick[] }) {
  return (
    <div className="hidden overflow-hidden rounded-xl border border-line lg:block">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Your picks, newest first</caption>
        <thead className="bg-panel text-xs text-muted">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">Round</th>
            <th scope="col" className="px-4 py-3 font-medium">Choice</th>
            <th scope="col" className="px-4 py-3 font-medium">Outcome</th>
            <th scope="col" className="px-4 py-3 font-medium">Paid</th>
            <th scope="col" className="px-4 py-3 font-medium">Refund</th>
            <th scope="col" className="px-4 py-3 font-medium">Verify</th>
          </tr>
        </thead>
        <tbody>
          {picks.map((pick) => (
            <tr key={`${pick.roundId}-${pick.paymentTx}`} className="border-t border-line align-top">
              <td className="px-4 py-3">
                <RoundLink roundId={pick.roundId} className={LINK} />
              </td>
              <td className="px-4 py-3 font-mono">{pick.choice}</td>
              <td className="px-4 py-3">
                <OutcomePill outcome={pick.outcome} />
              </td>
              <td className="px-4 py-3 text-muted">{utcText(pick.paidAt)}</td>
              <td className="px-4 py-3">
                <RefundCell refundTx={pick.refundTx} />
              </td>
              <td className="px-4 py-3">
                <VerifyLink roundId={pick.roundId} className={LINK} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
