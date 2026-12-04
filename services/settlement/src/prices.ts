export type Sample = { ts: string; price: string; quoteId: string }

export type Ring = {
  push: (sample: Sample) => void
  since: (cutoffMs: number) => Sample[]
}

export function createRing(capacity: number): Ring {
  const items: Array<{ ms: number; sample: Sample }> = []
  return {
    push(sample) {
      items.push({ ms: Date.parse(sample.ts), sample })
      if (items.length > capacity) items.shift()
    },
    since(cutoffMs) {
      return items.filter((item) => item.ms > cutoffMs).map((item) => item.sample)
    },
  }
}

// 240 minutes at one sample per 15 seconds.
export const ring = createRing(960)
