import { describe, expect, it } from 'vitest'
import { createPublicClient, createWalletClient, http, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { loadConfig } from './config.js'
import { buildRecordValue, writeRecord } from './ens.js'

// Writes one ghostrace.record on Sepolia with the scoped hot key. Run: ENS_SMOKE=1 npx vitest run src/ens.smoke.test.ts
describe.skipIf(!process.env.ENS_SMOKE)('ENS testnet smoke', () => {
  it('writes one ghostrace.record on Sepolia', async () => {
    const config = loadConfig()
    const account = privateKeyToAccount(config.ENS_HOT_KEY as Hex)
    const transport = http(config.SEPOLIA_RPC_URL)
    const walletClient = createWalletClient({ account, chain: sepolia, transport })
    const publicClient = createPublicClient({ chain: sepolia, transport })
    const value = buildRecordValue({
      record: { w: 0, l: 0, t: 0, n: 0, brier: null },
      fortune: { hit: 0, n: 0 },
      updated: new Date().toISOString(),
    })
    const hash = await writeRecord({ walletClient, publicClient, name: config.ENS_NAME, value })
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/)
  }, 180_000)
})
