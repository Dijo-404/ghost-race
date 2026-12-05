import Link from 'next/link'
import type { RoundSummary } from '@/lib/rounds'
import { ghostMove, resultLabel } from '@/lib/dashboard'
import { EmptyState } from '@/components/ui/EmptyState'
import { RoundPortrait } from '@/components/ui/RoundPortrait'
import { Table } from '@/components/ui/Table'
import { Button } from '@/components/ui/Button'

type Props = { rounds: RoundSummary[] | null }

const LINK = 'inline-flex min-h-11 items-center font-mono text-xs text-primary-hover underline-offset-4 hover:underline md:min-h-0'

export function RecentRounds({ rounds }: Props) {
  return (
    <section aria-labelledby="recent-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="recent-heading" className="text-headline text-paper">
          Recent rounds
        </h2>
        <Button href="/verify" variant="tertiary" size="md">
          Verify a round
        </Button>
      </div>
      {rounds === null ? (
        <p className="text-sm text-muted">No data yet. The API did not return recent rounds.</p>
      ) : rounds.length === 0 ? (
        <EmptyState title="No rounds yet">Rounds appear here once the ghost seals its first move.</EmptyState>
      ) : (
        <>
          <Table caption="Recent rounds" className="hidden md:block">
            <thead>
              <tr>
                <th scope="col" className="text-left">Round</th>
                <th scope="col" className="text-left">Ghost move</th>
                <th scope="col" className="text-left">Result</th>
                <th scope="col" className="text-right">Move</th>
                <th scope="col" className="text-left">Links</th>
              </tr>
            </thead>
            <tbody>
              {rounds.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap font-mono text-xs text-soft">{r.id}</td>
                  <td className="whitespace-nowrap font-mono text-xs text-soft">{ghostMove(r) ?? 'sealed'}</td>
                  <td className="whitespace-nowrap text-soft">{resultLabel(r)}</td>
                  <td className="whitespace-nowrap text-right font-mono text-xs tnum text-soft">
                    {r.result?.status === 'ok' ? `${r.result.moveBps} bps` : 'No data yet'}
                  </td>
                  <td>
                    <span className="flex gap-4">
                      <Link href={`/verify/${encodeURIComponent(r.id)}`} className={LINK}>
                        Verify<span className="sr-only"> {r.id}</span>
                      </Link>
                      <Link href={`/replay/${encodeURIComponent(r.id)}`} className={LINK}>
                        Replay<span className="sr-only"> {r.id}</span>
                      </Link>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          <ul className="grid grid-cols-1 gap-3 min-[520px]:grid-cols-2 md:hidden">
            {rounds.map((r) => (
              <li key={r.id} className="min-w-0">
                <RoundPortrait
                  id={r.id}
                  move={ghostMove(r)}
                  verdict={resultLabel(r)}
                  verifyHref={`/verify/${encodeURIComponent(r.id)}`}
                  replayHref={`/replay/${encodeURIComponent(r.id)}`}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
