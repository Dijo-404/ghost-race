import { env } from './env'

export type HbarBalance = { state: 'known'; tinybar: string } | { state: 'missing' } | { state: 'unknown' }

const ACCOUNT_ID = /^\d+\.\d+\.\d+$/

// A missing account is a fact the Mirror Node gave; a failed read is unknown, never zero.
export async function readHbarBalance(accountId: string, fetchFn: typeof fetch = fetch): Promise<HbarBalance> {
  if (!ACCOUNT_ID.test(accountId)) return { state: 'unknown' }
  try {
    const res = await fetchFn(`${env.mirrorUrl}/api/v1/accounts/${accountId}`)
    if (res.status === 404) return { state: 'missing' }
    if (!res.ok) return { state: 'unknown' }
    const body: unknown = await res.json()
    const balance = pickTinybar(body)
    return balance === null ? { state: 'unknown' } : { state: 'known', tinybar: balance }
  } catch {
    return { state: 'unknown' }
  }
}

function pickTinybar(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('balance' in body)) return null
  const inner = body.balance
  if (typeof inner !== 'object' || inner === null || !('balance' in inner)) return null
  const tinybar = inner.balance
  return typeof tinybar === 'number' && Number.isSafeInteger(tinybar) && tinybar >= 0 ? String(tinybar) : null
}
