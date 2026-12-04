import { isRoundId } from './round.js'

const RETRIES = 3
const RETRY_MS = 2000
const HEDERA_TX = /^0\.0\.\d+@\d+\.\d{9}$/

export async function tries<T>(sleep: (ms: number) => Promise<unknown>, fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      if (attempt === RETRIES) throw err
      await sleep(RETRY_MS)
    }
  }
}

async function getJson(fetchFn: typeof fetch, url: string): Promise<unknown> {
  const res = await fetchFn(url, { redirect: 'error' })
  if (!res.ok) throw new Error(`${url} returned ${res.status}`)
  return res.json()
}

export async function currentId(fetchFn: typeof fetch, apiUrl: string): Promise<string> {
  const body = (await getJson(fetchFn, `${apiUrl}/api/rounds/current`)) as { id?: unknown } | null
  if (typeof body?.id !== 'string' || !isRoundId(body.id)) throw new Error('current round has no valid id')
  return body.id
}

export async function paidPicks(fetchFn: typeof fetch, apiUrl: string, id: string): Promise<number> {
  const body = (await getJson(fetchFn, `${apiUrl}/api/rounds/${id}`)) as { picks?: unknown } | null
  if (!Array.isArray(body?.picks)) throw new Error(`round ${id} has no picks list`)
  // Free picks carry `free-<uuid>` and settlement treats them as unpaid, so only a real Hedera tx counts.
  return body.picks.filter((p: { paymentTx?: unknown; outcome?: unknown }) => {
    return typeof p?.paymentTx === 'string' && HEDERA_TX.test(p.paymentTx) && p.outcome !== 'late'
  }).length
}
