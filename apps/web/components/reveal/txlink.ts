import { hashscanTx, sepoliaTx } from '../../lib/links'

const SEPOLIA_HASH = /^0x[0-9a-fA-F]{64}$/

// A malformed network value shows as text without a link, never as a broken URL.
export function refundLink(txId: string): string | null {
  try {
    return hashscanTx(txId)
  } catch {
    return null
  }
}

export function swapLink(hash: string): string | null {
  return SEPOLIA_HASH.test(hash) ? sepoliaTx(hash) : null
}
