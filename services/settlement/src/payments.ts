import { fetchTransaction, MirrorError, toMirrorTxId } from '@ghost/protocol/mirror'

export type PaymentExpect = {
  payee: string
  amountTinybar: string
  windowStart: Date
  windowEnd: Date
}

export type PaymentDeps = { fetch: typeof fetch; mirrorUrl: string }

export type PaymentFailure = 'malformed_id' | 'not_found' | 'not_success' | 'wrong_payee' | 'wrong_amount'

export type PaymentResult =
  | { ok: false; reason: PaymentFailure }
  | {
      ok: true
      payer: string
      amountTinybar: string
      consensusTimestamp: string
      inWindow: boolean
    }

// Node and fee-collector accounts pay or receive fees, never the player.
const NON_PAYER = new Set(['0.0.3', '0.0.98'])
const CONSENSUS = /^\d+\.\d{9}$/

function nanos(consensus: string): bigint {
  const [seconds = '0', frac = '0'] = consensus.split('.')
  return BigInt(seconds) * 1_000_000_000n + BigInt(frac)
}

export async function verifyPayment(
  txId: string,
  expected: PaymentExpect,
  deps: PaymentDeps,
): Promise<PaymentResult> {
  let mirrorId: string
  try {
    mirrorId = toMirrorTxId(txId)
  } catch {
    return { ok: false, reason: 'malformed_id' }
  }

  const tx = await fetchTransaction(deps.mirrorUrl, mirrorId, { fetch: deps.fetch })
  if (tx === null) return { ok: false, reason: 'not_found' }
  if (tx.result !== 'SUCCESS') return { ok: false, reason: 'not_success' }
  if (!CONSENSUS.test(tx.consensusTimestamp)) {
    throw new MirrorError('bad_response', 'consensus timestamp has an unexpected shape')
  }

  const credits = tx.transfers.filter((t) => t.account === expected.payee)
  if (credits.length === 0) return { ok: false, reason: 'wrong_payee' }
  const received = credits.reduce((sum, t) => sum + BigInt(t.amount), 0n)
  const amount = BigInt(expected.amountTinybar)
  if (received !== amount) return { ok: false, reason: 'wrong_amount' }

  // Mirror nets the fee into the fee payer's entry, so the payer's debit is at least amount, not exactly amount.
  const txPayer = txId.split('@')[0]
  const debits = tx.transfers.filter(
    (t) => t.account !== expected.payee && !NON_PAYER.has(t.account) && BigInt(t.amount) <= -amount,
  )
  const debit = debits.find((t) => t.account === txPayer) ?? debits[0]
  if (!debit) return { ok: false, reason: 'wrong_amount' }

  const at = nanos(tx.consensusTimestamp)
  const start = BigInt(expected.windowStart.getTime()) * 1_000_000n
  const end = BigInt(expected.windowEnd.getTime()) * 1_000_000n

  return {
    ok: true,
    payer: debit.account,
    amountTinybar: expected.amountTinybar,
    consensusTimestamp: tx.consensusTimestamp,
    inWindow: at >= start && at < end,
  }
}
