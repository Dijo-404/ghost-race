import { REVEAL_GRACE_SECONDS, ROUND_SECONDS } from '@ghost/protocol/constants'

const ID = /^r-\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/
const READ_LAG_MS = 60_000

export function isRoundId(id: string): boolean {
  return ID.test(id)
}

function opensMs(id: string): number {
  const ms = isRoundId(id) ? Date.parse(`${id.slice(2, 18)}:00Z`) : NaN
  if (Number.isNaN(ms)) throw new Error(`bad round id: ${id}`)
  return ms
}

export function nextId(id: string): string {
  const ms = opensMs(id) + ROUND_SECONDS * 1000
  return `r-${new Date(ms).toISOString().slice(0, 16)}Z`
}

// Reads start a minute after close so the Mirror Node has the quotes; the reveal may land until the grace ends.
export function timesOf(id: string): { readyMs: number; deadlineMs: number } {
  const closesMs = opensMs(id) + ROUND_SECONDS * 1000
  return { readyMs: closesMs + READ_LAG_MS, deadlineMs: closesMs + REVEAL_GRACE_SECONDS * 1000 }
}
