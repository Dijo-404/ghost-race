import type { PlayerPicks } from '../../lib/picks'
import { hbarText } from './format'

export function Totals({ totals }: { totals: PlayerPicks['totals'] }) {
  const cells = [
    { label: 'Picks', value: String(totals.picks) },
    { label: 'Wins', value: String(totals.wins) },
    { label: 'Losses', value: String(totals.losses) },
    { label: 'Refunded', value: hbarText(totals.refundedTinybar) },
    { label: 'Paid', value: hbarText(totals.paidTinybar) },
  ]
  return (
    <dl aria-label="Totals" className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-5">
      {cells.map(({ label, value }) => (
        <div key={label} className="space-y-1 bg-panel p-4">
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="break-words font-mono text-lg">{value}</dd>
          <dd className="text-xs text-muted">n = {totals.picks}</dd>
        </div>
      ))}
    </dl>
  )
}
