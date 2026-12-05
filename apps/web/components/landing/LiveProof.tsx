import type { LandingData } from '../../lib/landing'
import { hbar, moveOf, utcClock, verdictOf } from '../../lib/landing'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { RoundPortrait } from '../ui/RoundPortrait'
import { Stat } from '../ui/Stat'
import { Table } from '../ui/Table'
import { Split } from './Split'

const UNAVAILABLE = 'Live data unavailable'

export function LiveProof({ data }: { data: LandingData | null }) {
  const loading = data === null
  const stats = data?.stats ?? null
  const scored = data?.ghost?.record.n
  const rows = data?.proof ?? []
  const asOf = data && data.loadedAt > 0 ? `${utcClock(data.loadedAt)} UTC` : null
  const empty = loading ? 'Loading live data' : data.proof === null ? UNAVAILABLE : 'No data yet'
  return (
    <Split
      id="proof"
      eyebrow="Live proof"
      title={
        <>
          The latest rounds. <span className="text-paper">Read from the ledger.</span>
        </>
      }
      description={`Rounds come from the public rounds feed, newest first. Each card links to the six checks for that round. Data as of ${asOf ?? 'not yet loaded'}.`}
    >
      {rows.length > 0 ? (
        <ul className="grid grid-cols-1 gap-4 min-[400px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {rows.map((row) => (
            <li key={row.id} className="min-w-0">
              <RoundPortrait
                id={row.id}
                move={moveOf(row)}
                verdict={verdictOf(row)}
                verifyHref={`/verify/${row.id}`}
                replayHref={`/replay/${row.id}`}
                className="h-full"
              />
            </li>
          ))}
        </ul>
      ) : null}
      <Table caption="Latest rounds with the ghost move, its call and links to verify each round">
        <thead>
          <tr>
            <th scope="col">Round</th>
            <th scope="col">Ghost move</th>
            <th scope="col">Ghost call</th>
            <th scope="col">Check</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={4} className="text-muted">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row.id}>
                <td className="font-mono text-[13px] text-soft">{row.id}</td>
                <td className="text-soft">{moveOf(row) ?? 'sealed'}</td>
                <td className="text-soft">{verdictOf(row) ?? 'No data yet'}</td>
                <td>
                  <span className="flex gap-1">
                    <Button href={`/verify/${row.id}`} variant="tertiary" size="md">
                      Verify
                    </Button>
                    <Button href={`/replay/${row.id}`} variant="tertiary" size="md">
                      Replay
                    </Button>
                  </span>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </Table>
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <Stat
            label="Rounds sealed"
            value={loading ? null : stats ? stats.sealed : null}
            sampleSize={stats?.sealed}
          />
        </Card>
        <Card>
          <Stat label="Rounds scored" value={loading ? null : (scored ?? null)} sampleSize={scored} />
        </Card>
        <Card>
          <Stat
            label="Paid entries"
            value={loading ? null : stats ? stats.paidEntries : null}
            sampleSize={stats?.paidEntries}
          />
        </Card>
        <Card>
          <Stat
            label="HBAR refunded"
            value={loading ? null : stats ? hbar(stats.refundedTinybar) : null}
            sampleSize={stats?.refunds}
          />
        </Card>
      </div>
      <p className="mt-4 text-[13px] leading-5 text-muted">
        Method: rounds sealed counts rounds with a paid HCS entry in the ledger feed. Rounds scored is the ghost
        record. Paid entries and refunds are the ledger entries that are not team accounts. Each figure shows its n.
      </p>
    </Split>
  )
}
