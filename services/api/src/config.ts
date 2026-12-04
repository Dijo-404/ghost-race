import { z } from 'zod';

const tinybar = z.string().regex(/^\d+$/, 'must be a whole number of tinybar');
const accountId = z.string().regex(/^0\.0\.\d+$/, 'must look like 0.0.N');

const schema = z
  .object({
    DATABASE_URL: z.string().default('postgres://postgres:postgres@localhost:5432/ghost_race'),
    GHOST_URL: z.url().default('http://localhost:8001'),
    SETTLEMENT_URL: z.url().default('http://localhost:8002'),
    INTERNAL_TOKEN: z.string().default('dev-internal-token'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(8003),
    CORS_ORIGIN: z.string().default('http://localhost:3000'),
    MIRROR_NODE_URL: z.url().default('https://testnet.mirrornode.hedera.com'),
    TOPIC_COMMITS: accountId.default('0.0.1001'),
    TOPIC_ROUNDS: accountId.default('0.0.1002'),
    TOPIC_LEDGER: accountId.default('0.0.1003'),
    ENTRY_FEE_TINYBAR: tinybar.default('50000000'),
    FORTUNE_FEE_TINYBAR: tinybar.default('100000000'),
    FACILITATOR_URL: z.string().default('http://localhost:4000'),
    GHOST_ACCOUNT_ID: accountId.default('0.0.1000'),
    TEAM_ACCOUNTS: z
      .string()
      .default('')
      .transform((s) =>
        s
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ENS_NAME: z.string().default('ghost.localhost'),
    HEDERA_NETWORK: z.enum(['testnet', 'mainnet', 'previewnet']).default('testnet'),
    X402_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    DEMO_PAYER_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    ENTRY_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
    PAYER_ACCOUNT_ID: z.union([accountId, z.literal('')]).default(''),
    PAYER_PRIVATE_KEY: z.string().default(''),
  })
  .superRefine((cfg, ctx) => {
    if (!cfg.DEMO_PAYER_ENABLED) return;
    if (!cfg.PAYER_ACCOUNT_ID) {
      ctx.addIssue({ code: 'custom', path: ['PAYER_ACCOUNT_ID'], message: 'is required when DEMO_PAYER_ENABLED is true' });
    } else if (!cfg.TEAM_ACCOUNTS.includes(cfg.PAYER_ACCOUNT_ID)) {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYER_ACCOUNT_ID'],
        message: 'must be listed in TEAM_ACCOUNTS so its revenue is excluded',
      });
    }
    if (!cfg.PAYER_PRIVATE_KEY) {
      ctx.addIssue({ code: 'custom', path: ['PAYER_PRIVATE_KEY'], message: 'is required when DEMO_PAYER_ENABLED is true' });
    }
  });

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const present = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = schema.safeParse(present);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid API configuration. Fix these variables in .env:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
