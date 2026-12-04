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
