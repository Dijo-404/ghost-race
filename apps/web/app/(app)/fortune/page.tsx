'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { buyFortune } from '@/components/fortune/buy'
import { BuyPanel } from '@/components/fortune/BuyPanel'
import { PageHeader } from '@/components/ui/PageHeader'
import { env } from '@/lib/env'
import { payFortune, SERVER_PAYER_FALLBACK, type PayStep } from '@/lib/pay'
import { subscribeWallet } from '@/lib/wallet'

const STAGES = [
  ['Sealed', 'Sealed. The claim stays hidden until the deadline.'],
  ['Cracking open', 'The deadline has passed. The ghost reveals the claim and the close is checked.'],
  ['Called it', 'The close landed on the side of the threshold the ghost named.'],
  ['Wrong', 'The close landed on the other side of the threshold.'],
  ['No reveal in time', 'No reveal in time. The ghost loses this one.'],
]

export default function FortunePage() {
  const router = useRouter()
  const [speed, setSpeed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState<PayStep | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [account, setAccount] = useState<string | null>(null)

  useEffect(() => subscribeWallet((w) => setAccount(w.status === 'connected' ? w.accountId : null)), [])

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
    <div className="space-y-8">
      <PageHeader eyebrow="Side path" title="Fortune" description="A sealed claim about a price, opened at a deadline." />
      <div className="grid gap-8 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <BuyPanel
            speed={speed}
            onSpeed={setSpeed}
            busy={busy}
            step={step}
            error={error}
            onBuy={buy}
            account={account}
            configured={env.useMock || SERVER_PAYER_FALLBACK || Boolean(env.walletConnectProjectId)}
            serverPayer={SERVER_PAYER_FALLBACK}
            mock={env.useMock}
          />
        </div>
        <section aria-labelledby="stages" className="lg:col-span-7">
          <h2 id="stages" className="eyebrow mb-4">The five stages</h2>
          <ol className="grid gap-3 sm:grid-cols-2">
            {STAGES.map(([name, text], i) => (
              <li key={name} className="flex gap-4 rounded-xl border border-edge bg-surface-1 p-4">
                <span className="font-mono text-xs text-faint">0{i + 1}</span>
                <span className="space-y-1">
                  <span className="block text-sm font-medium text-paper">{name}</span>
                  <span className="block text-sm text-muted">{text}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  )
}
