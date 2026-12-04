import type { GhostStats } from '@/lib/api.types'
import { CalibrationChart } from './CalibrationChart'
import { PriceChart } from './PriceChart'
import type { ChartPoint } from './data'

const START = Date.UTC(2026, 11, 4, 12, 0, 0)
const STEP_MS = 15_000
const COUNT = 20

function sample(seed: number): ChartPoint[] {
  let state = seed
  let price = 64000
  return Array.from({ length: COUNT }, (_, i) => {
    state = (state * 1103515245 + 12345) % 2147483648
    price += ((state / 2147483648) - 0.5) * 40
    return { t: START + i * STEP_MS, v: Math.round(price * 100) / 100 }
  })
}

function bpsLine(seed: number): ChartPoint[] {
  return sample(seed).map((p) => ({ t: p.t, v: Math.round((p.v / 64000 - 1) * 10000) }))
}

// shortcut: api.types declares upRate as number, contract says nullable, cast until api.types follows the contract
const bins: GhostStats['calibration'] = [
  { bin: '0.0-0.2', n: 4, upRate: 0.25 },
  { bin: '0.2-0.4', n: 0, upRate: null as unknown as number },
  { bin: '0.4-0.6', n: 6, upRate: 0.5 },
  { bin: '0.6-0.8', n: 5, upRate: 0.8 },
  { bin: '0.8-1.0', n: 2, upRate: 1 },
]

const wideBins: GhostStats['calibration'] = Array.from({ length: 10 }, (_, i) => {
  const lo = (i / 10).toFixed(2)
  const hi = ((i + 1) / 10).toFixed(2)
  return { bin: `${lo}-${hi}`, n: i % 3 === 1 ? 0 : i + 2, upRate: i % 3 === 1 ? (null as unknown as number) : (i + 1) / 11 }
})

export function PriceChartDemo() {
  return (
    <div className="flex flex-col gap-10">
      <section className="flex flex-col gap-2">
        <h2 className="text-sm text-muted">Price</h2>
        <PriceChart price={sample(7)} ariaLabel="Demo price line" />
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm text-muted">Race, ghost hidden</h2>
        <PriceChart price={sample(11)} player={bpsLine(3)} ghost="hidden" unit="bps" ariaLabel="Demo race line" />
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm text-muted">Race, ghost revealed</h2>
        <PriceChart
          price={sample(11)}
          player={bpsLine(3)}
          ghost={bpsLine(5)}
          unit="bps"
          ariaLabel="Demo race line with ghost"
        />
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm text-muted">Calibration</h2>
        <CalibrationChart bins={bins} />
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm text-muted">Calibration, 10 bins at 390 px</h2>
        <div className="w-full max-w-[350px]">
          <CalibrationChart bins={wideBins} />
        </div>
      </section>
    </div>
  )
}
