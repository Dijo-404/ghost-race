import type { FortuneState } from '../../lib/api.types'

export type CookieStage = 'sealed' | 'cracking' | 'called_it' | 'wrong' | 'void'

export function cookieStage(
  state: FortuneState,
  hit: boolean | null,
  deadlineMs: number,
  serverNowMs: number,
): CookieStage {
  if (state === 'void') return 'void'
  if (state === 'revealed') {
    if (hit === true) return 'called_it'
    if (hit === false) return 'wrong'
    return 'cracking'
  }
  return serverNowMs >= deadlineMs ? 'cracking' : 'sealed'
}

export const POLL_SLOW_MS = 10_000
export const POLL_FAST_MS = 2_000

export function pollDelay(fortune: { state: FortuneState; outcome: { hit: boolean } | null; deadline: string }, serverNowMs: number): number | null {
  const stage = cookieStage(fortune.state, fortune.outcome?.hit ?? null, Date.parse(fortune.deadline), serverNowMs)
  if (stage === 'called_it' || stage === 'wrong' || stage === 'void') return null
  const leftMs = Date.parse(fortune.deadline) - serverNowMs
  return stage === 'cracking' || leftMs <= 60_000 ? POLL_FAST_MS : POLL_SLOW_MS
}
