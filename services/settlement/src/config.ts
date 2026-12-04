import { z } from 'zod'

const text = z.string().default('')
const seconds = (fallback: number) => z.coerce.number().int().positive().default(fallback)
const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true')
const accountList = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  )

export const configSchema = z.object({
  HEDERA_NETWORK: z.enum(['testnet', 'mainnet', 'previewnet']).default('testnet'),
  MIRROR_NODE_URL: z.url().default('https://testnet.mirrornode.hedera.com'),
  GHOST_ACCOUNT_ID: text,
  OPERATOR_ACCOUNT_ID: text,
  OPERATOR_PRIVATE_KEY: text,
  TOPIC_COMMITS: text,
  TOPIC_ROUNDS: text,
  TOPIC_LEDGER: text,

  UNISWAP_API_KEY: text,
  QUOTE_CHAIN_ID: z.coerce.number().int().default(1),
  SWAP_CHAIN_ID: z.coerce.number().int().default(11155111),
  SEPOLIA_RPC_URL: text,
  GHOST_EVM_KEY: text,

  ENS_NAME: text,
  ENS_HOT_KEY: text,
  ENS_OWNER_KEY: text,

  ENTRY_FEE_TINYBAR: z.string().regex(/^\d+$/).default('50000000'),
  FORTUNE_FEE_TINYBAR: z.string().regex(/^\d+$/).default('100000000'),

  MAX_SWAP_USD: z.coerce.number().nonnegative().default(5),
  MAX_DAILY_USD: z.coerce.number().nonnegative().default(50),
  GHOST_PAUSED: flag,

  TEAM_ACCOUNTS: accountList,

  SEAL_LEAD_SECONDS: seconds(60),
  ENTRY_WINDOW_SECONDS: seconds(60),
  ROUND_SECONDS: seconds(300),

  DATABASE_URL: text,
  GHOST_URL: z.url().default('http://localhost:8001'),
  INTERNAL_TOKEN: text,
  SETTLEMENT_PORT: z.coerce.number().int().min(1).max(65535).default(8002),
})

export type Config = z.infer<typeof configSchema>

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  return configSchema.parse(env)
}
