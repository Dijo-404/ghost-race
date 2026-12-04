// HashPack through Hedera WalletConnect, used to pay x402 entry fees and fortunes.

export type WalletSession = {
  accountId: string
}

export async function connectWallet(): Promise<WalletSession> {
  throw new Error('not implemented')
}

export async function disconnectWallet(): Promise<void> {
  throw new Error('not implemented')
}

export function getWalletSession(): WalletSession | null {
  throw new Error('not implemented')
}
