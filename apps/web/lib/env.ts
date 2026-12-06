export type Env = {
  apiUrl: string
  mirrorUrl: string
  ensName: string
  sepoliaRpcUrl: string
  walletConnectProjectId: string
  useMock: boolean
  mockRoundState: string
  devPlayerAccount: string
  payerMode: 'wallet' | 'server'
  roundAttestationPublicKey: string
}

export type PublicEnv = {
  NEXT_PUBLIC_API_URL?: string
  NEXT_PUBLIC_MIRROR_URL?: string
  NEXT_PUBLIC_ENS_NAME?: string
  NEXT_PUBLIC_SEPOLIA_RPC_URL?: string
  NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?: string
  NEXT_PUBLIC_USE_MOCK?: string
  NEXT_PUBLIC_MOCK_ROUND_STATE?: string
  NEXT_PUBLIC_DEV_PLAYER_ACCOUNT?: string
  NEXT_PUBLIC_PAYER_MODE?: string
  NEXT_PUBLIC_ROUND_ATTESTATION_PUBLIC_KEY?: string
}

const DEFAULTS: Env = {
  apiUrl: 'http://localhost:8003',
  mirrorUrl: 'https://testnet.mirrornode.hedera.com',
  ensName: '',
  sepoliaRpcUrl: '',
  walletConnectProjectId: '',
  useMock: false,
  mockRoundState: 'entry',
  devPlayerAccount: '',
  payerMode: 'wallet',
  roundAttestationPublicKey: '',
}

export function readEnv(source: PublicEnv): Env {
  return {
    apiUrl: source.NEXT_PUBLIC_API_URL || DEFAULTS.apiUrl,
    mirrorUrl: source.NEXT_PUBLIC_MIRROR_URL || DEFAULTS.mirrorUrl,
    ensName: source.NEXT_PUBLIC_ENS_NAME || DEFAULTS.ensName,
    sepoliaRpcUrl: source.NEXT_PUBLIC_SEPOLIA_RPC_URL || DEFAULTS.sepoliaRpcUrl,
    walletConnectProjectId:
      source.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || DEFAULTS.walletConnectProjectId,
    useMock: source.NEXT_PUBLIC_USE_MOCK === 'true',
    mockRoundState: source.NEXT_PUBLIC_MOCK_ROUND_STATE || DEFAULTS.mockRoundState,
    devPlayerAccount: source.NEXT_PUBLIC_DEV_PLAYER_ACCOUNT || DEFAULTS.devPlayerAccount,
    payerMode: source.NEXT_PUBLIC_PAYER_MODE === 'server' ? 'server' : 'wallet',
    roundAttestationPublicKey:
      source.NEXT_PUBLIC_ROUND_ATTESTATION_PUBLIC_KEY || DEFAULTS.roundAttestationPublicKey,
  }
}

// Next inlines NEXT_PUBLIC_* only when each name is read literally, so process.env is not passed whole.
export const env: Env = readEnv({
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  NEXT_PUBLIC_MIRROR_URL: process.env.NEXT_PUBLIC_MIRROR_URL,
  NEXT_PUBLIC_ENS_NAME: process.env.NEXT_PUBLIC_ENS_NAME,
  NEXT_PUBLIC_SEPOLIA_RPC_URL: process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL,
  NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID,
  NEXT_PUBLIC_USE_MOCK: process.env.NEXT_PUBLIC_USE_MOCK,
  NEXT_PUBLIC_MOCK_ROUND_STATE: process.env.NEXT_PUBLIC_MOCK_ROUND_STATE,
  NEXT_PUBLIC_DEV_PLAYER_ACCOUNT: process.env.NEXT_PUBLIC_DEV_PLAYER_ACCOUNT,
  NEXT_PUBLIC_PAYER_MODE: process.env.NEXT_PUBLIC_PAYER_MODE,
  NEXT_PUBLIC_ROUND_ATTESTATION_PUBLIC_KEY: process.env.NEXT_PUBLIC_ROUND_ATTESTATION_PUBLIC_KEY,
})
