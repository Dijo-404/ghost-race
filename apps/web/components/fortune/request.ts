import type { FortuneRequest } from '../../lib/api.types'

export function buildFortuneRequest(speed: boolean): FortuneRequest | undefined {
  return speed ? { horizon: 'speed' } : undefined
}
