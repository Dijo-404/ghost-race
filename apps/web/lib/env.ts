export type Env = {
  apiUrl: string
  mirrorUrl: string
  ensName: string
  sepoliaRpcUrl: string
  walletConnectProjectId: string
}

export type PublicEnv = {
  NEXT_PUBLIC_API_URL?: string
  NEXT_PUBLIC_MIRROR_URL?: string
  NEXT_PUBLIC_ENS_NAME?: string
  NEXT_PUBLIC_SEPOLIA_RPC_URL?: string
  NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?: string
}

const DEFAULTS: Env = {
  apiUrl: 'http://localhost:8003',
  mirrorUrl: 'https://testnet.mirrornode.hedera.com',
  ensName: '',
  sepoliaRpcUrl: '',
  walletConnectProjectId: '',
}

export function readEnv(source: PublicEnv): Env {
  return {
    apiUrl: source.NEXT_PUBLIC_API_URL || DEFAULTS.apiUrl,
    mirrorUrl: source.NEXT_PUBLIC_MIRROR_URL || DEFAULTS.mirrorUrl,
    ensName: source.NEXT_PUBLIC_ENS_NAME || DEFAULTS.ensName,
    sepoliaRpcUrl: source.NEXT_PUBLIC_SEPOLIA_RPC_URL || DEFAULTS.sepoliaRpcUrl,
    walletConnectProjectId:
      source.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || DEFAULTS.walletConnectProjectId,
  }
}

// Next inlines NEXT_PUBLIC_* only when each name is read literally, so process.env is not passed whole.
export const env: Env = readEnv({
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  NEXT_PUBLIC_MIRROR_URL: process.env.NEXT_PUBLIC_MIRROR_URL,
  NEXT_PUBLIC_ENS_NAME: process.env.NEXT_PUBLIC_ENS_NAME,
  NEXT_PUBLIC_SEPOLIA_RPC_URL: process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL,
  NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID,
})
