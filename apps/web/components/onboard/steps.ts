import type { WalletSession } from '../../lib/wallet'

// confirm current URL at build time
export const FAUCET_URL = 'https://portal.hedera.com/faucet'

export type Step = 'account' | 'connect' | 'play'

export const RAIL: { step: Step; label: string; title: string }[] = [
  { step: 'account', label: 'Get testnet HBAR', title: 'Get testnet HBAR' },
  { step: 'connect', label: 'Connect wallet', title: 'Connect HashPack' },
  { step: 'play', label: 'First pick', title: 'Make a first pick' },
]

export function nextStep(session: WalletSession | null, skipped: boolean): Step {
  if (session || skipped) return 'play'
  return 'account'
}
