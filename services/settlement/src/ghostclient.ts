import { z } from 'zod'
import type { Context } from './ctx.js'

export type RefundReason = 'player_beats_ghost' | 'void_round' | 'late_entry' | 'fortune_seal_failed'

export class GhostError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message = code,
  ) {
    super(message)
    this.name = 'GhostError'
  }
}

export class GhostUnauthorized extends GhostError {
  constructor(code = 'UNAUTHORIZED', message = code) {
    super(401, code, message)
    this.name = 'GhostUnauthorized'
  }
}

export class GhostPausedError extends GhostError {
  constructor(code = 'GHOST_PAUSED', message = code) {
    super(423, code, message)
    this.name = 'GhostPausedError'
  }
}

export class TooEarlyError extends GhostError {
  constructor(code = 'TOO_EARLY', message = code) {
    super(425, code, message)
    this.name = 'TooEarlyError'
  }
}

export class GhostUnavailable extends GhostError {
  constructor(message = 'UPSTREAM_UNAVAILABLE') {
    super(503, 'UPSTREAM_UNAVAILABLE', message)
    this.name = 'GhostUnavailable'
  }
}

const commitSchema = z.object({
  id: z.string(),
  commitment: z.string(),
  topicId: z.string(),
  sequence: z.number(),
  consensusTimestamp: z.string(),
})

const revealSchema = z.object({
  id: z.string(),
  plan: z.record(z.string(), z.unknown()),
  salt: z.string(),
  swapTx: z.string().nullable(),
  swapError: z.string().nullable(),
  sequence: z.number(),
  consensusTimestamp: z.string(),
})

const sealFortuneSchema = z.object({
  id: z.string(),
  commitment: z.string(),
  topicId: z.string(),
  sequence: z.number(),
  consensusTimestamp: z.string(),
  deadline: z.string(),
})

const revealFortuneSchema = z.object({
  id: z.string(),
  plan: z.record(z.string(), z.unknown()),
  salt: z.string(),
  sequence: z.number(),
  consensusTimestamp: z.string(),
})

const refundSchema = z.object({ tx: z.string() })

export type CommitResult = z.infer<typeof commitSchema>
export type RevealResult = z.infer<typeof revealSchema>
export type SealFortuneResult = z.infer<typeof sealFortuneSchema>
export type RevealFortuneResult = z.infer<typeof revealFortuneSchema>
export type RefundResult = z.infer<typeof refundSchema>

export type GhostClientOptions = {
  baseUrl: string
  token: string
  fetch: typeof fetch
  timeoutMs?: number
  sleep?: (ms: number) => Promise<void>
}

const MAX_ATTEMPTS = 3
const REVEAL_TIMEOUT_MS = 60_000
const FORTUNE_ID = /^f-[0-9a-z-]+$/

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export function createGhostClient(options: GhostClientOptions) {
  const { baseUrl, token, fetch: send, timeoutMs = 10_000, sleep = wait } = options

  async function once(path: string, body: unknown, limitMs: number) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), limitMs)
    try {
      const res = await send(`${baseUrl.replace(/\/$/, '')}${path}`, {
        method: 'POST',
        headers: { 'x-internal-token': token, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
        signal: controller.signal,
      })
      const text = await res.text()
      let data: unknown
      try {
        data = text ? JSON.parse(text) : undefined
      } catch {
        data = undefined
      }
      return { status: res.status, data }
    } finally {
      clearTimeout(timer)
    }
  }

  async function call<S extends z.ZodType>(
    path: string,
    schema: S,
    body?: unknown,
    limitMs = timeoutMs,
  ): Promise<z.output<S>> {
    for (let attempt = 1; ; attempt++) {
      const res = await once(path, body, limitMs).catch(() => undefined)
      if (res && res.status < 500) return parse(schema, settle(res.status, res.data))
      if (attempt === MAX_ATTEMPTS) throw new GhostUnavailable()
      await sleep(500 * 2 ** (attempt - 1))
    }
  }

  return {
    commit: (input: { game: 'race'; id: string; opensAt: string; closesAt: string }): Promise<CommitResult> =>
      call('/commit', commitSchema, input),

    reveal: (input: { game: 'race'; id: string }): Promise<RevealResult> =>
      call('/reveal', revealSchema, input, REVEAL_TIMEOUT_MS),

    sealFortune: (input: {
      id: string
      buyer: string
      paymentTx: string
      horizonSeconds: number
    }): Promise<SealFortuneResult> => call('/fortunes', sealFortuneSchema, input),

    revealFortune: async (id: string): Promise<RevealFortuneResult> => {
      if (!FORTUNE_ID.test(id)) throw new GhostError(400, 'BAD_ID', 'fortune id is malformed')
      return call(`/fortunes/${encodeURIComponent(id)}/reveal`, revealFortuneSchema)
    },

    refund: (input: {
      roundId: string
      account: string
      amountTinybar: string
      reason: RefundReason
    }): Promise<RefundResult> => call('/refunds', refundSchema, input),
  }
}

export type GhostClient = ReturnType<typeof createGhostClient>

export function ghostFromContext(ctx: Pick<Context, 'config' | 'fetch'>): GhostClient {
  return createGhostClient({
    baseUrl: ctx.config.GHOST_URL,
    token: ctx.config.INTERNAL_TOKEN,
    fetch: ctx.fetch,
  })
}

function settle(status: number, data: unknown): unknown {
  if (status >= 200 && status < 300) return data
  const error = (data as { error?: { code?: unknown; message?: unknown } } | undefined)?.error
  const code = typeof error?.code === 'string' ? error.code : undefined
  const message = typeof error?.message === 'string' ? error.message : undefined
  if (status === 401) throw new GhostUnauthorized(code, message)
  if (status === 423) throw new GhostPausedError(code, message)
  if (status === 425) throw new TooEarlyError(code, message)
  throw new GhostError(status, code ?? `HTTP_${status}`, message)
}

function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data)
  if (!result.success) throw new GhostError(502, 'BAD_RESPONSE', 'ghost response is missing a required field')
  return result.data
}
