export type Priority = 'score' | 'sample'

export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>

export type Bucket = { acquire: (priority: Priority) => Promise<void> }

export const wait: Sleep = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true },
    )
  })

// Sampling reserves one token so a scoring quote is never queued behind it.
export function createBucket(opts: { ratePerSec: number; clock: () => Date; sleep: Sleep }): Bucket {
  const { ratePerSec, clock, sleep } = opts
  let tokens = ratePerSec
  let last = clock().getTime()

  const refill = (): void => {
    const now = clock().getTime()
    tokens = Math.min(ratePerSec, tokens + (Math.max(0, now - last) * ratePerSec) / 1000)
    last = now
  }

  return {
    async acquire(priority) {
      const need = priority === 'score' ? 1 : 2
      for (;;) {
        refill()
        if (tokens >= need) {
          tokens -= 1
          return
        }
        await sleep(Math.ceil(((need - tokens) * 1000) / ratePerSec))
      }
    },
  }
}
