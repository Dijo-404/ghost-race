import { getKv, setKv } from '@ghost/store/kv'
import type { Job } from '../ctx.js'
import { ghostFromContext } from '../ghostclient.js'
import { createHcsPublisher } from '../hcs.js'
import { createRounds, runScheduler, tryLock } from '../rounds.js'
import { sharedClient } from '../uniswap.js'

const rounds: Job = {
  name: 'rounds',
  async start(ctx) {
    let engine: ReturnType<typeof createRounds> | undefined
    return runScheduler({
      log: ctx.log,
      lock: () => tryLock(ctx.pool()),
      tick: () => {
        engine ??= createRounds({
          kv: {
            get: <T>(key: string) => getKv<T>(ctx.pool(), key),
            set: (key, value) => setKv(ctx.pool(), key, value),
          },
          ghost: ghostFromContext(ctx),
          uniswap: sharedClient(ctx),
          hcs: createHcsPublisher(ctx.config),
          clock: ctx.clock,
          log: ctx.log,
          chainId: ctx.config.QUOTE_CHAIN_ID,
        })
        return engine.tick()
      },
    })
  },
}

export default rounds
