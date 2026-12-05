import type { GhostStats } from '../../lib/api.types'
import { Table } from '../ui/Table'

type Props = { bins: GhostStats['calibration'] }

export function CalibrationTable({ bins }: Props) {
  return (
    <Table caption="Calibration by bin: share of UP calls and rounds in each bin">
      <thead>
        <tr>
          <th scope="col">Bin</th>
          <th scope="col">UP rate</th>
          <th scope="col" className="text-right">Sample</th>
        </tr>
      </thead>
      <tbody>
        {bins.map((b) => (
          <tr key={b.bin}>
            <th scope="row" className="font-mono text-xs font-normal text-muted">{b.bin}</th>
            <td className="font-mono text-paper">
              {b.upRate === null ? 'No data yet' : `${Math.round(b.upRate * 100)}% UP`}
            </td>
            <td className="text-right font-mono text-xs text-muted">{`n = ${b.n} rounds`}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}
