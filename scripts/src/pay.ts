import { AccountId, Client, Hbar, PrivateKey, TransactionId, TransferTransaction } from '@hashgraph/sdk'
import { need, opt } from './env.js'

export type PaymentRequirements = {
  x402Version: number
  resource: unknown
  scheme: string
  network: string
  asset: string
  payTo: string
  amount: string
  maxTimeoutSeconds: number
  extra: { feePayer: string }
}
export type Signer = (req: PaymentRequirements, terms: Terms) => Promise<string>
export type Choice = 'UP' | 'DOWN'
export type Pick = { id: string; player: string; choice: string; paymentTx: string }
export type Fortune = { id: string; commit: unknown; deadline: string }
export type Row = { label: string; pass: boolean; detail: string }
export type Net = { apiUrl: string; fetch?: typeof fetch }
export type Terms = { ghost: string; network: string; maxTinybar: string }
export type Ctx = Net & {
  payer: string
  ghost: string
  network: string
  entryTinybar: string
  fortuneTinybar: string
  signPayment: Signer
}

// Confirmed from the facilitator's GET /supported, see docs/x402.md; same value as services/api x402.ts NETWORK.
export const EXPECTED_NETWORK = 'hedera:testnet'
const HBAR_ASSET = '0.0.0'
const ACCOUNT = /^0\.0\.\d+$/

type Reply = { status: number; body: unknown }

const USAGE = `Usage:
  pay check <roundId> <UP|DOWN>
  pay pick <roundId> <UP|DOWN>
  pay fortune [--horizon speed]`

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined
}

function errorCode(body: unknown): string | undefined {
  const code = (body as { error?: { code?: unknown } } | null | undefined)?.error?.code
  return str(code)
}

function failure(reply: Reply): string {
  const err = (reply.body as { error?: { message?: unknown } } | null | undefined)?.error
  const code = errorCode(reply.body)
  const message = str(err?.message)
  return message === undefined ? `HTTP ${reply.status}` : `HTTP ${reply.status} ${code ?? ''}: ${message}`.trim()
}

async function call(d: Net, path: string, body: unknown, header?: string): Promise<Reply> {
  const send = d.fetch ?? fetch
  const res = await send(`${d.apiUrl}${path}`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json', ...(header === undefined ? {} : { 'PAYMENT-SIGNATURE': header }) },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = undefined
  }
  return { status: res.status, body: parsed }
}

// Keeps every accepts[0] field and the top-level resource, since the signer builds the payment payload from them.
export function parseRequirements(body: unknown): PaymentRequirements {
  const b = body as { x402Version?: unknown; resource?: unknown; accepts?: unknown } | null | undefined
  const accepts = b?.accepts
  const a = (Array.isArray(accepts) ? accepts[0] : undefined) as Record<string, unknown> | undefined
  const scheme = str(a?.scheme)
  const network = str(a?.network)
  const asset = str(a?.asset)
  const payTo = str(a?.payTo)
  const amount = str(a?.amount)
  const extra = a?.extra as { feePayer?: unknown } | undefined
  const feePayer = str(extra?.feePayer)
  const timeout = a?.maxTimeoutSeconds
  if (
    scheme === undefined ||
    network === undefined ||
    asset === undefined ||
    payTo === undefined ||
    amount === undefined ||
    !/^\d+$/.test(amount) ||
    feePayer === undefined ||
    typeof b?.resource !== 'object' ||
    b.resource === null ||
    typeof timeout !== 'number' ||
    typeof b?.x402Version !== 'number'
  ) {
    throw new Error(
      '402 response has no usable accepts[0]: need x402Version, resource, scheme, network, asset, payTo, a numeric amount, maxTimeoutSeconds and extra.feePayer',
    )
  }
  return { ...a, x402Version: b.x402Version, resource: b.resource, scheme, network, asset, payTo, amount, maxTimeoutSeconds: timeout, extra: { feePayer } }
}

function pickOf(body: unknown): Pick | undefined {
  const p = (body as { pick?: Record<string, unknown> } | null | undefined)?.pick
  const id = str(p?.id)
  const player = str(p?.player)
  const choice = str(p?.choice)
  const paymentTx = str(p?.paymentTx)
  if (id === undefined || player === undefined || choice === undefined || paymentTx === undefined) return undefined
  return { id, player, choice, paymentTx }
}

function fortuneOf(body: unknown): Fortune {
  const f = body as Record<string, unknown> | null | undefined
  const id = str(f?.id)
  const deadline = str(f?.deadline)
  if (id === undefined || deadline === undefined || f?.commit === undefined) {
    throw new Error(`unexpected fortune response: ${JSON.stringify(body)}`)
  }
  return { id, commit: f.commit, deadline }
}

// Refuses a 402 that names another payee, asset, network, or more than the expected fee.
export function checkTerms(req: PaymentRequirements, t: Terms): void {
  if (req.asset !== HBAR_ASSET) throw new Error(`asset ${req.asset}, expected ${HBAR_ASSET}`)
  if (req.payTo !== t.ghost) throw new Error(`payTo ${req.payTo} differs from GHOST_ACCOUNT_ID ${t.ghost}`)
  if (req.network !== t.network) throw new Error(`network ${req.network}, expected ${t.network}`)
  if (BigInt(req.amount) > BigInt(t.maxTinybar)) {
    throw new Error(`amount ${req.amount} exceeds expected fee ${t.maxTinybar} tinybar`)
  }
}

// Builds and signs the payer's half of the Hedera transfer. The facilitator adds the fee payer's signature.
// DER only: the SDK reads a raw 64-hex key as Ed25519 even when it is ECDSA, so the signature would not match the account.
export function payerSigner(p: { payer: string; key: string; client?: Client }): Signer {
  if (/^(0x)?[0-9a-f]{64}$/i.test(p.key)) throw new Error('payer key is raw hex: use the DER key (toStringDer), not the raw key')
  const key = PrivateKey.fromStringDer(p.key)
  return async (req, terms) => {
    checkTerms(req, terms)
    const feePayer = req.extra.feePayer
    if (!ACCOUNT.test(feePayer) || feePayer === p.payer) throw new Error(`fee payer ${feePayer} cannot be the payer`)
    if (req.payTo === p.payer) throw new Error('payTo is the payer account')
    const tiny = Number(req.amount)
    if (!Number.isSafeInteger(tiny) || tiny <= 0) throw new Error(`amount ${req.amount} is not a positive tinybar count`)
    const client = p.client ?? Client.forTestnet()
    let tx: TransferTransaction
    try {
      tx = new TransferTransaction()
        .setTransactionId(TransactionId.generate(AccountId.fromString(feePayer)))
        .addHbarTransfer(p.payer, Hbar.fromTinybars(-tiny))
        .addHbarTransfer(req.payTo, Hbar.fromTinybars(tiny))
        .freezeWith(client)
    } finally {
      if (p.client === undefined) await client.close()
    }
    await tx.sign(key)
    const accepted = {
      scheme: req.scheme,
      network: req.network,
      asset: req.asset,
      amount: req.amount,
      payTo: req.payTo,
      maxTimeoutSeconds: req.maxTimeoutSeconds,
      extra: req.extra,
    }
    const payload = { x402Version: req.x402Version, resource: req.resource, accepted, payload: { transaction: Buffer.from(tx.toBytes()).toString('base64') } }
    return Buffer.from(JSON.stringify(payload)).toString('base64')
  }
}

export function termsFor(ctx: Ctx, maxTinybar: string): Terms {
  return { ghost: ctx.ghost, network: ctx.network, maxTinybar }
}

// Pays once. Sends no payment first, expects 402, checks the terms, signs, sends the paid request once. Never retries.
// Terms come from env when the caller gives none, so seed.ts keeps working without passing them.
function envTerms(maxName: 'ENTRY_FEE_TINYBAR' | 'FORTUNE_FEE_TINYBAR'): Terms {
  return { ghost: need('GHOST_ACCOUNT_ID'), network: EXPECTED_NETWORK, maxTinybar: need(maxName) }
}

// Asks the pick route for its 402 without paying, and checks the terms. Seed uses it before it creates any account.
export async function quotePick(
  d: Net & { roundId: string; choice: Choice; player: string; terms: Terms },
): Promise<PaymentRequirements> {
  const reply = await call(d, `/api/rounds/${encodeURIComponent(d.roundId)}/pick`, { choice: d.choice, player: d.player })
  if (reply.status !== 402) throw new Error(`expected 402 before payment, got ${failure(reply)}`)
  const req = parseRequirements(reply.body)
  checkTerms(req, d.terms)
  return req
}

async function paid(d: Net, path: string, body: unknown, signPayment: Signer, terms: Terms): Promise<Reply> {
  const first = await call(d, path, body)
  if (first.status !== 402) throw new Error(`expected 402 before payment, got ${failure(first)}`)
  const req = parseRequirements(first.body)
  checkTerms(req, terms)
  const header = await signPayment(req, terms)
  return call(d, path, body, header)
}

export async function payPick(
  d: Net & { roundId: string; choice: Choice; player: string; signPayment: Signer; terms?: Terms },
): Promise<Pick> {
  const terms = d.terms ?? envTerms('ENTRY_FEE_TINYBAR')
  const reply = await paid(d, `/api/rounds/${encodeURIComponent(d.roundId)}/pick`, { choice: d.choice, player: d.player }, d.signPayment, terms)
  const pick = reply.status === 200 ? pickOf(reply.body) : undefined
  if (pick === undefined) throw new Error(`paid pick failed: ${failure(reply)}`)
  return pick
}

export async function payFortune(d: Net & { buyer: string; horizon?: string; signPayment: Signer; terms?: Terms }): Promise<Fortune> {
  const body = d.horizon === undefined ? { buyer: d.buyer } : { buyer: d.buyer, horizon: d.horizon }
  const reply = await paid(d, '/api/fortunes', body, d.signPayment, d.terms ?? envTerms('FORTUNE_FEE_TINYBAR'))
  if (reply.status !== 200) throw new Error(`paid fortune failed: ${failure(reply)}`)
  return fortuneOf(reply.body)
}

// Each row is a check. Only a failed 402 stops the run; a failed paid retry skips the replay row.
export async function payCheck(
  d: Net & { roundId: string; choice: Choice; player: string; signPayment: Signer; terms: Terms },
): Promise<Row[]> {
  const path = `/api/rounds/${encodeURIComponent(d.roundId)}/pick`
  const body = { choice: d.choice, player: d.player }
  const rows: Row[] = []

  const first = await call(d, path, body)
  let req: PaymentRequirements
  try {
    if (first.status !== 402) throw new Error(`expected 402, got ${failure(first)}`)
    req = parseRequirements(first.body)
    checkTerms(req, d.terms)
  } catch (err) {
    rows.push({ label: '402 unpaid', pass: false, detail: (err as Error).message })
    rows.push({ label: 'paid retry 200', pass: false, detail: 'skipped: no valid 402' })
    rows.push({ label: 'replay 409 PAYMENT_REPLAYED', pass: false, detail: 'skipped: no valid 402' })
    return rows
  }
  rows.push({ label: '402 unpaid', pass: true, detail: `payTo ${req.payTo} asset ${req.asset} amount ${req.amount}` })

  const header = await d.signPayment(req, d.terms)
  const retry = await call(d, path, body, header)
  const pick = retry.status === 200 ? pickOf(retry.body) : undefined
  if (pick === undefined) {
    rows.push({ label: 'paid retry 200', pass: false, detail: failure(retry) })
    rows.push({ label: 'replay 409 PAYMENT_REPLAYED', pass: false, detail: 'skipped: paid retry did not return 200' })
    return rows
  }
  rows.push({ label: 'paid retry 200', pass: true, detail: `pick ${pick.id}` })

  const replay = await call(d, path, body, header)
  const replayed = replay.status === 409 && errorCode(replay.body) === 'PAYMENT_REPLAYED'
  rows.push({
    label: 'replay 409 PAYMENT_REPLAYED',
    pass: replayed,
    detail: replayed ? '409 PAYMENT_REPLAYED' : failure(replay),
  })
  return rows
}

type Cmd = { kind: 'check' | 'pick'; roundId: string; choice: Choice } | { kind: 'fortune'; horizon?: string }

function parseArgs(argv: string[]): Cmd | undefined {
  const [sub, a, b] = argv
  if ((sub === 'check' || sub === 'pick') && argv.length === 3 && a !== undefined && (b === 'UP' || b === 'DOWN')) {
    return { kind: sub === 'check' ? 'check' : 'pick', roundId: a, choice: b }
  }
  if (sub === 'fortune' && argv.length === 1) return { kind: 'fortune' }
  if (sub === 'fortune' && argv.length === 3 && a === '--horizon' && b === 'speed') return { kind: 'fortune', horizon: b }
  return undefined
}

export async function runPay(argv: string[], load: () => Ctx): Promise<number> {
  const cmd = parseArgs(argv)
  if (cmd === undefined) {
    console.error(USAGE)
    return 1
  }
  try {
    const ctx = load()
    if (cmd.kind === 'fortune') {
      const f = await payFortune({ ...ctx, buyer: ctx.payer, horizon: cmd.horizon, terms: termsFor(ctx, ctx.fortuneTinybar) })
      console.log(`id: ${f.id}\ncommit: ${JSON.stringify(f.commit)}\ndeadline: ${f.deadline}`)
      return 0
    }
    if (cmd.kind === 'pick') {
      const p = await payPick({ ...ctx, roundId: cmd.roundId, choice: cmd.choice, player: ctx.payer, terms: termsFor(ctx, ctx.entryTinybar) })
      console.log(`id: ${p.id}\nplayer: ${p.player}\npaymentTx: ${p.paymentTx}`)
      return 0
    }
    const rows = await payCheck({ ...ctx, roundId: cmd.roundId, choice: cmd.choice, player: ctx.payer, terms: termsFor(ctx, ctx.entryTinybar) })
    for (const row of rows) console.log(`${row.pass ? 'PASS' : 'FAIL'}  ${row.label}  ${row.detail}`)
    return rows.every((row) => row.pass) ? 0 : 1
  } catch (err) {
    console.error((err as Error).message)
    return 1
  }
}

export function liveCtx(): Ctx {
  need('PAYER_PRIVATE_KEY')
  return {
    apiUrl: opt('API_URL', 'http://localhost:8003'),
    payer: need('PAYER_ACCOUNT_ID'),
    ghost: need('GHOST_ACCOUNT_ID'),
    network: EXPECTED_NETWORK,
    entryTinybar: need('ENTRY_FEE_TINYBAR'),
    fortuneTinybar: need('FORTUNE_FEE_TINYBAR'),
    signPayment: payerSigner({ payer: need('PAYER_ACCOUNT_ID'), key: need('PAYER_PRIVATE_KEY') }),
  }
}

export default async function (argv: string[]): Promise<void> {
  process.exit(await runPay(argv, liveCtx))
}
