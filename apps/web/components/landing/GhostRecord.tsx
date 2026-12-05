import type { LandingData } from '../../lib/landing'
import { EYEBROW, H2, MONO, MUTED, PANEL, SECTION } from './style'

const UNAVAILABLE = 'Live data unavailable'

export function GhostRecord({ data }: { data: LandingData | null }) {
  const ghost = data?.ghost ?? null
  const loading = data === null
  const record = ghost?.record
  const cells = [
    { label: 'Wins', value: record ? String(record.w) : null },
    { label: 'Losses', value: record ? String(record.l) : null },
    { label: 'Flat', value: record ? String(record.t) : null },
    { label: 'Brier score', value: record ? (record.brier === null ? 'No data yet' : record.brier.toFixed(3)) : null },
  ]
  return (
    <section id="ghost" aria-labelledby="ghost-title" className={SECTION}>
      <div className="grid gap-10 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <p className={EYEBROW}>The ghost</p>
          <h2 id="ghost-title" className={`mt-4 ${H2}`}>
            Its record against the market. <span className="text-[#f7f8f8]">Not against players.</span>
          </h2>
          <p className={`mt-6 text-[15px] leading-6 ${MUTED}`}>
            Wins count UP or DOWN calls that matched the move. Flat counts calls inside the 3 bps band. Brier is the
            average squared error of the ghost’s probability, where lower is better.
          </p>
        </div>
        <div className="space-y-6 lg:col-span-8">
          <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {cells.map((cell) => (
              <div key={cell.label} className={`p-5 ${PANEL}`}>
                <dt className={`text-[13px] ${MUTED}`}>{cell.label}</dt>
                <dd className="mt-3 font-mono text-[28px] leading-none text-[#f7f8f8] md:text-[36px]">
                  {loading ? 'Loading' : cell.value ?? UNAVAILABLE}
                </dd>
              </div>
            ))}
          </dl>
          <p className={`font-mono text-[13px] ${MUTED}`}>
            n = {record ? record.n : '-'} scored rounds
            {ghost ? `, Ghost's Fortune ${ghost.fortune.hit} of ${ghost.fortune.n} (n = ${ghost.fortune.n})` : ''}.
            A sample this small can swing with a few rounds.
          </p>
          <div className={`p-5 md:p-6 ${PANEL}`}>
            <h3 className="text-[15px] font-semibold text-[#f7f8f8]">Calibration: how often the ghost said UP</h3>
            {ghost ? (
              <ul className="mt-5 space-y-4">
                {ghost.calibration.map((bin) => (
                  <li key={bin.bin} className="grid grid-cols-[6.5rem_1fr] items-center gap-3 md:grid-cols-[8rem_1fr_9rem] md:gap-4">
                    <span className={`text-[13px] ${MONO}`}>{bin.bin}</span>
                    <span
                      aria-hidden="true"
                      className="block h-2 min-w-0 overflow-hidden rounded-full bg-[#1c1d20] md:col-start-2"
                    >
                      {bin.upRate === null ? null : (
                        <span className="block h-full rounded-full bg-[#9fb6d9]" style={{ width: `${bin.upRate * 100}%` }} />
                      )}
                    </span>
                    <span className={`col-span-2 text-[13px] md:col-span-1 md:col-start-3 ${MUTED}`}>
                      {bin.upRate === null ? `No data yet, n = ${bin.n}` : `${Math.round(bin.upRate * 100)}% UP, n = ${bin.n}`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={`mt-4 text-sm ${MUTED}`}>{loading ? 'Loading' : UNAVAILABLE}</p>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
