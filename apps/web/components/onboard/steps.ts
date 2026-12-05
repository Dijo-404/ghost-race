import type { WalletSession } from '../../lib/wallet'
import { countdownParts } from '@/components/race/format'

// confirm current URL at build time
export const FAUCET_URL = 'https://portal.hedera.com/faucet'

export type Step = 'connect' | 'fund' | 'play'

export const RAIL: { step: Step; label: string; title: string }[] = [
  { step: 'connect', label: 'Connect wallet', title: 'Connect HashPack' },
  { step: 'fund', label: 'Get testnet HBAR', title: 'Get testnet HBAR' },
  { step: 'play', label: 'First pick', title: 'Make a first pick' },
]

// A skip goes straight to the last step; a wallet is needed before the funding step can check a balance.
export function currentStep(session: WalletSession | null, skipped: boolean, stored: Step | null): Step {
  if (skipped) return 'play'
  if (!session) return 'connect'
  return stored === 'play' || stored === 'connect' ? stored : 'fund'
}

// serverNowMs is the server clock, so a device clock that is off does not shift the countdown.
export function entryNote(round: { state: string; opensAt: string } | null, serverNowMs: number): string {
  if (!round) return 'The round could not be loaded. The dashboard shows it when it is back.'
  if (round.state === 'entry') return 'An entry window is open now.'
  const ms = Date.parse(round.opensAt) - serverNowMs
  const parts = round.state === 'sealed' && ms > 0 ? countdownParts(ms) : null
  if (parts) {
    return `The next entry window opens in ${parts.minutes}:${String(parts.seconds).padStart(2, '0')}.`
  }
  return 'No entry window is open. The dashboard shows the next round when it is announced.'
}
