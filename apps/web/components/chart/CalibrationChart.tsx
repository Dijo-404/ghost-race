import type { GhostStats } from '@/lib/api.types'

type Props = { bins: GhostStats['calibration'] }

function pctOf(b: GhostStats['calibration'][number]): number | null {
  return b.n > 0 && b.upRate !== null ? Math.round(b.upRate * 100) : null
}

export function CalibrationChart({ bins }: Props) {
  const summary = bins
    .map((b) => {
      const pct = pctOf(b)
      return `${b.bin}: ${pct === null ? 'No data yet' : `${pct}% UP`}, n ${b.n}`
    })
    .join('. ')
  return (
    <figure className="w-full">
      <div className="flex h-44 w-full items-end gap-2 lg:h-72" role="list" aria-label="Calibration by bin">
        {bins.map((b) => {
          const pct = pctOf(b)
          return (
            <div key={b.bin} role="listitem" className="flex h-full min-w-0 flex-1 flex-col justify-end gap-1 text-center">
              <div className="relative w-full flex-1 border-b border-line">
                {pct !== null && (
                  <div className="absolute inset-x-0 bottom-0 bg-ghost" style={{ height: `${pct}%` }} />
                )}
              </div>
              <span className="break-all text-[10px] text-muted">{b.bin}</span>
              <span className="text-[10px] text-paper">{`n ${b.n}`}</span>
            </div>
          )
        })}
      </div>
      <figcaption className="sr-only">{summary}</figcaption>
    </figure>
  )
}
