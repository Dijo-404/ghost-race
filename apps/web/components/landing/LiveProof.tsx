import Link from 'next/link'
import { hbar, utcClock, type LandingData } from '../../lib/landing'
import { EYEBROW, H2, LINK, MONO, MUTED, PANEL, SECTION } from './style'

const UNAVAILABLE = 'Live data unavailable'

function moveText(row: LandingData['proof'][number]): string {
  const { round } = row
  if (!round) return UNAVAILABLE
  if (!round.result) return 'Not scored yet'
  if (round.result.status === 'void') return `Void: ${round.result.reason.replaceAll('_', ' ')}`
  const { moveBps, ghostDir } = round.result
  return `${moveBps > 0 ? '+' : ''}${moveBps} bps, ${ghostDir}`
}

function callText(row: LandingData['proof'][number]): string {
  const { round } = row
  if (!round) return UNAVAILABLE
  if (!round.result) return 'No data yet'
  if (round.result.status === 'void') return 'Not scored'
  return round.result.ghostCorrect ? 'Called it' : 'Missed'
}

function Counter({ label, value, n }: { label: string; value: string | null; n: number | null }) {
  return (
    <div className={`p-5 md:p-6 ${PANEL}`}>
      <p className={`text-[13px] ${MUTED}`}>{label}</p>
      <p className="mt-3 break-words font-mono text-[28px] leading-none text-[#f7f8f8] md:text-[40px]">
        {value ?? UNAVAILABLE}
      </p>
      <p className={`mt-3 font-mono text-[12px] ${MUTED}`}>{n === null ? 'n not available' : `n = ${n}`}</p>
    </div>
  )
}

export function LiveProof({ data }: { data: LandingData | null }) {
  const loading = data === null
  const stats = data?.stats ?? null
  const scored = data?.ghost?.record.n ?? null
  const asOf = data && data.loadedAt > 0 ? `${utcClock(data.loadedAt)} UTC` : null
  return (
    <section id="proof" aria-labelledby="proof-title" className={SECTION}>
      <div className="grid gap-10 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <p className={EYEBROW}>Live proof</p>
          <h2 id="proof-title" className={`mt-4 ${H2}`}>
            The latest rounds. <span className="text-[#f7f8f8]">Read from the ledger.</span>
          </h2>
          <p className={`mt-6 text-[15px] leading-6 ${MUTED}`}>
            Rounds come from the public ledger feed, newest first. Each row links to the six checks for that round.
            Data as of {asOf ?? 'not yet loaded'}.
          </p>
        </div>
        <div className="min-w-0 lg:col-span-8">
          <div className="rounded-xl border border-white/8">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">Latest rounds with the ghost move, its call and links to verify each round</caption>
              <thead className="hidden bg-[#0f1011] text-[12px] uppercase tracking-[0.4px] text-[#8a8f98] md:table-header-group">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Round</th>
                  <th scope="col" className="px-4 py-3 font-medium">Ghost move</th>
                  <th scope="col" className="px-4 py-3 font-medium">Ghost call</th>
                  <th scope="col" className="px-4 py-3 font-medium">Check</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={4} className={`block px-4 py-6 md:table-cell ${MUTED}`}>Loading live data</td>
                  </tr>
                ) : data.proof.length === 0 ? (
                  <tr>
                    <td colSpan={4} className={`block px-4 py-6 md:table-cell ${MUTED}`}>No data yet</td>
                  </tr>
                ) : (
                  data.proof.map((row) => (
                    <tr key={row.id} className="block border-t border-[#23252a] px-4 py-3 first:border-t-0 md:table-row md:p-0">
                      <td className={`block break-all px-0 py-1 text-[13px] md:table-cell md:px-4 md:py-4 md:align-top ${MONO}`}>{row.id}</td>
                      <td className="block px-0 py-1 text-[#d0d6e0] md:table-cell md:px-4 md:py-4 md:align-top">{moveText(row)}</td>
                      <td className="block px-0 py-1 text-[#d0d6e0] md:table-cell md:px-4 md:py-4 md:align-top">{callText(row)}</td>
                      <td className="block px-0 py-2 md:table-cell md:px-4 md:py-4 md:align-top">
                        <span className="flex flex-wrap gap-x-4 gap-y-2">
                          <Link href={`/verify/${row.id}`} className={`inline-flex min-h-11 items-center ${LINK}`}>
                            Verify
                          </Link>
                          <Link href={`/replay/${row.id}`} className={`inline-flex min-h-11 items-center ${LINK}`}>
                            Replay
                          </Link>
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Counter
              label="Rounds sealed"
              value={loading ? null : stats ? String(stats.sealed) : null}
              n={stats?.sealed ?? null}
            />
            <Counter label="Rounds scored" value={loading ? null : scored === null ? null : String(scored)} n={scored} />
            <Counter
              label="Paid entries"
              value={loading ? null : stats ? String(stats.paidEntries) : null}
              n={stats?.paidEntries ?? null}
            />
            <Counter
              label="HBAR refunded"
              value={loading ? null : stats ? hbar(stats.refundedTinybar) : null}
              n={stats?.refunds ?? null}
            />
          </div>
          <p className={`mt-4 text-[13px] leading-5 ${MUTED}`}>
            Method: rounds sealed counts rounds with a paid HCS entry in the ledger feed. Rounds scored is the ghost
            record. Paid entries and refunds are the ledger entries that are not team accounts. Each figure shows its n.
          </p>
        </div>
      </div>
    </section>
  )
}
