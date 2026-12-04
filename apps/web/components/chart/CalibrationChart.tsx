import type { GhostStats } from '@/lib/api.types'

type Props = { bins: GhostStats['calibration'] }

export function CalibrationChart({ bins }: Props) {
  return (
    <div className="flex h-44 w-full items-end gap-2" role="list" aria-label="Calibration by bin">
      {bins.map((b) => {
        const pct = b.n > 0 && b.upRate !== null ? Math.round(b.upRate * 100) : null
        return (
          <div key={b.bin} role="listitem" className="flex h-full flex-1 flex-col justify-end gap-1 text-center">
            <div className="relative w-full flex-1 border-b border-line">
              {pct !== null && (
                <div className="absolute inset-x-0 bottom-0 bg-ghost" style={{ height: `${pct}%` }} />
              )}
            </div>
            <span className="text-[10px] text-muted">{b.bin}</span>
            <span className="text-[10px] text-paper">{`n ${b.n}`}</span>
          </div>
        )
      })}
    </div>
  )
}
