import { ApiError } from '../../lib/api'
import type { PayState, payFortune } from '../../lib/pay'
import { buildFortuneRequest } from './request'

export type BuyResult = { ok: true; id: string } | { ok: false; message: string }

export async function buyFortune(
  speed: boolean,
  pay: typeof payFortune,
  onState?: (s: PayState) => void,
): Promise<BuyResult> {
  let paid = false
  let notTaken = false
  let failure: string | null = null
  try {
    const created = await pay(buildFortuneRequest(speed)?.horizon, (s) => {
      if (s.step === 'settling') paid = true
      if (s.step === 'failed') {
        failure = s.message
        notTaken = s.notTaken === true
      }
      onState?.(s)
    })
    return { ok: true, id: created.id }
  } catch (err) {
    const message =
      notTaken && failure
        ? failure
        : err instanceof ApiError
          ? buyError(err, paid)
          : (failure ?? 'Could not buy a fortune. Try again.')
    return { ok: false, message }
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
