'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ApiError, createFortune } from '@/lib/api'
import { buildFortuneRequest } from '@/components/fortune/request'

const FAILED: Partial<Record<string, string>> = {
  INVALID_HORIZON: 'That cookie is not available right now. Try again with the standard cookie.',
  UPSTREAM_UNAVAILABLE: 'The fortune could not be made. Your payment is being refunded.',
}

export default function FortunePage() {
  const router = useRouter()
  const [speed, setSpeed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // shortcut: stands in for payFortune from #48, which sends no payment header yet
  async function buy() {
    setBusy(true)
    setError(null)
    try {
      const created = await createFortune(buildFortuneRequest(speed))
      router.push(`/fortune/${created.id}`)
    } catch (err) {
      setBusy(false)
      if (!(err instanceof ApiError)) {
        setError('Could not buy a fortune. Try again.')
        return
      }
      setError(FAILED[err.code] ?? `${err.message} ${err.hint}`)
    }
  }

  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Fortune</h1>
      <p className="text-sm text-muted">
        The ghost seals a claim about a price at a deadline. It cracks open at the deadline. The fee is a few cents of testnet HBAR.
      </p>
      <label className="flex items-center gap-3 text-sm">
        <input type="checkbox" checked={speed} onChange={(e) => setSpeed(e.target.checked)} disabled={busy} />
        Speed cookie (10 min, demo)
      </label>
      {error && (
        <p role="alert" className="text-sm text-muted">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={buy}
        disabled={busy}
        className="rounded-md border border-line bg-panel px-4 py-2 text-sm disabled:opacity-50"
      >
        {busy ? 'Buying' : 'Buy a fortune'}
      </button>
    </section>
  )
}
