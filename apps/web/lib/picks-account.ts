import { env } from './env'

// Mock mode has no wallet to pair with, so the dev account stands in for it.
export function pickAccount(wallet: string | null): string | null {
  if (wallet) return wallet
  return process.env.NEXT_PUBLIC_USE_MOCK === 'true' && env.devPlayerAccount ? env.devPlayerAccount : null
}
