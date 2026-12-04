import { priceOf } from '@ghost/protocol/score'
import { PAIR } from '@ghost/protocol/constants'
import type { Job } from '../ctx.js'
import { ring } from '../prices.js'
import { sharedClient, UniswapError } from '../uniswap.js'

export const SAMPLE_SECONDS = 15
export const BACKOFF_SECONDS = 30

const sampler: Job = {
  name: 'sampler',
  async start(ctx) {
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false

    const sample = async (): Promise<number> => {
      try {
        const quote = await sharedClient(ctx).quote(
          { chainId: ctx.config.QUOTE_CHAIN_ID, amountIn: PAIR.amountIn },
          { priority: 'sample' },
        )
        ring.push({
          ts: ctx.clock().toISOString().replace(/\.\d{3}Z$/, 'Z'),
          price: priceOf(quote.amountIn, quote.amountOut),
          quoteId: quote.quoteId,
        })
        return SAMPLE_SECONDS
      } catch (err) {
        const code = err instanceof UniswapError ? err.code : 'UNKNOWN'
        ctx.log.warn('price sample failed', { code, error: err instanceof Error ? err.message : String(err) })
        return code === 'RATE_LIMITED' ? BACKOFF_SECONDS : SAMPLE_SECONDS
      }
    }

    const tick = async (): Promise<void> => {
      const delay = await sample()
      if (!stopped) timer = setTimeout(() => void tick(), delay * 1000)
    }

    void tick()

    return async () => {
      stopped = true
      clearTimeout(timer)
    }
  },
}

export default sampler
