import type { WalletSession } from '../../lib/wallet'

// confirm current URL at build time
export const FAUCET_URL = 'https://portal.hedera.com/faucet'

export type Step = 'account' | 'connect' | 'play'

export function nextStep(session: WalletSession | null, skipped: boolean): Step {
  if (session || skipped) return 'play'
  return 'account'
}
