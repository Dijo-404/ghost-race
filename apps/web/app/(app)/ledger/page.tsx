import { ApiError, getLedger } from '@/lib/api'
import type { Ledger } from '@/lib/api.types'
import { LedgerView, type LedgerError } from '@/components/ledger/LedgerView'

export const metadata = { title: 'Ledger' }

export const dynamic = 'force-dynamic'

export default async function LedgerPage() {
  let ledger: Ledger | null = null
  let error: LedgerError | null = null
  try {
    ledger = await getLedger()
  } catch (err) {
    error =
      err instanceof ApiError
        ? { message: err.message, hint: err.hint }
        : { message: 'Could not load the ledger.', hint: 'Try again in a few seconds.' }
  }
  return <LedgerView ledger={ledger} error={error} readAt={new Date().toISOString()} />
}
