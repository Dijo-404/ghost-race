import type { PlayerPick } from '../../lib/picks'
import { Table } from '../ui/Table'
import { OutcomePill, RefundCell, RoundLink, VerifyLink, LINK } from './PickParts'
import { utcText } from './format'

export function PickTable({ picks }: { picks: PlayerPick[] }) {
  return (
    <Table caption="Your picks, newest first" className="hidden lg:block [&_table]:min-w-0">
      <thead>
        <tr>
          <th scope="col">Round</th>
          <th scope="col">Choice</th>
          <th scope="col">Outcome</th>
          <th scope="col">Paid</th>
          <th scope="col">Refund</th>
          <th scope="col">Verify</th>
        </tr>
      </thead>
      <tbody>
        {picks.map((pick) => (
          <tr key={`${pick.roundId}-${pick.paymentTx}`} className="align-top">
            <td>
              <RoundLink roundId={pick.roundId} className={LINK} />
            </td>
            <td className="font-mono">{pick.choice}</td>
            <td>
              <OutcomePill outcome={pick.outcome} />
            </td>
            <td className="whitespace-nowrap text-muted">{utcText(pick.paidAt)}</td>
            <td>
              <RefundCell refundTx={pick.refundTx} />
            </td>
            <td>
              <VerifyLink roundId={pick.roundId} className={LINK} />
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}
