import { createHcsPublisher } from '../hcs.js'
import type { Job } from '../ctx.js'
import { runHcsFees, type FeeEntry } from '../hcsfees.js'

const TICK_MS = 60_000

const hcsfees: Job = {
  name: 'hcsfees',
  async start(ctx) {
    const hcs = createHcsPublisher(ctx.config)
    const record = (e: FeeEntry) =>
      hcs.publish('ledger', {
        v: 1,
        type: 'ledger',
        kind: e.kind,
        source: e.source,
        amount: e.amount,
        unit: e.unit,
        payee: e.payee ?? undefined,
        tx: e.tx,
        ref: e.ref ?? undefined,
      })
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const loop = async (): Promise<void> => {
      await runHcsFees(ctx, { record })
      if (!stopped) timer = setTimeout(() => void loop(), TICK_MS)
    }
    void loop()
    return async () => {
      stopped = true
      clearTimeout(timer)
    }
  },
}

export default hcsfees
