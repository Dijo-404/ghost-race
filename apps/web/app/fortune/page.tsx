'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { buyFortune } from '@/components/fortune/buy'
import { payFortune, type PayStep } from '@/lib/pay'

const STEP_LABEL: Partial<Record<PayStep, string>> = {
  connecting: 'Connecting wallet',
  signing: 'Sign the payment',
  settling: 'Settling payment',
}

export default function FortunePage() {
  const router = useRouter()
  const [speed, setSpeed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState<PayStep | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function buy() {
    setBusy(true)
    setStep(null)
    setError(null)
    const result = await buyFortune(speed, payFortune, (s) => setStep(s.step))
    if (result.ok) {
      router.push(`/fortune/${result.id}`)
      return
    }
    setBusy(false)
    setError(result.message)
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
        {busy ? (step && STEP_LABEL[step]) || 'Buying' : 'Buy a fortune'}
      </button>
    </section>
  )
}
