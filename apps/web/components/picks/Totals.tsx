import type { PlayerPicks } from '../../lib/picks'
import { Card } from '../ui/Card'
import { Stat } from '../ui/Stat'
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
    <div aria-label="Totals" className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
      {cells.map(({ label, value }) => (
        <Card key={label}>
          <Stat label={label} value={value} note={`n = ${totals.picks}`} />
        </Card>
      ))}
    </div>
  )
}
