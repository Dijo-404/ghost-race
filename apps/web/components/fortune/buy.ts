import { ApiError } from '../../lib/api'
import type { FortuneCreated, FortuneRequest } from '../../lib/api.types'
import { buildFortuneRequest } from './request'

export type CreateFortune = (body?: FortuneRequest, paymentHeader?: string) => Promise<FortuneCreated>

export type BuyResult = { ok: true; id: string } | { ok: false; message: string }

export async function buyFortune(
  speed: boolean,
  paymentHeader: string | undefined,
  create: CreateFortune,
): Promise<BuyResult> {
  try {
    const created = await create(buildFortuneRequest(speed), paymentHeader)
    return { ok: true, id: created.id }
  } catch (err) {
    return { ok: false, message: buyError(err, Boolean(paymentHeader)) }
  }
}

// The refund line is true only when the API ran and a payment was sent.
export function buyError(err: unknown, paid: boolean): string {
  if (!(err instanceof ApiError)) return 'Could not buy a fortune. Try again.'
  if (err.code === 'INVALID_HORIZON') {
    return 'That cookie is not available right now. Try again with the standard cookie.'
  }
  if (err.status === 402) return 'Payment is required for this fortune. Settle the fee and try again.'
  if (err.code === 'UPSTREAM_UNAVAILABLE') {
    if (err.status === 503 && paid) return 'The fortune could not be made. Your payment is being refunded.'
    return err.status === 0 ? err.hint : `${err.message} ${err.hint}`
  }
  return `${err.message} ${err.hint}`
}
