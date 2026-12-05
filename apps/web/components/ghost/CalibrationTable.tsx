import type { GhostStats } from '../../lib/api.types'

type Props = { bins: GhostStats['calibration'] }

export function CalibrationTable({ bins }: Props) {
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">Calibration by bin: share of UP calls and rounds in each bin</caption>
      <thead>
        <tr className="border-b border-line text-left text-xs text-muted">
          <th scope="col" className="py-2 font-medium">Bin</th>
          <th scope="col" className="py-2 font-medium">UP rate</th>
          <th scope="col" className="py-2 text-right font-medium">Sample</th>
        </tr>
      </thead>
      <tbody>
        {bins.map((b) => (
          <tr key={b.bin} className="border-b border-line">
            <th scope="row" className="py-2 text-left font-mono text-xs font-normal text-muted">{b.bin}</th>
            <td className="py-2 font-mono text-paper">
              {b.upRate === null ? 'No data yet' : `${Math.round(b.upRate * 100)}% UP`}
            </td>
            <td className="py-2 text-right font-mono text-xs text-muted">{`n = ${b.n} rounds`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
