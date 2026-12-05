import type { PayStep } from '../../lib/pay'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'

type Props = {
  speed: boolean
  onSpeed: (next: boolean) => void
  busy: boolean
  step: PayStep | null
  error: string | null
  onBuy: () => void
}

const STEP_LABEL: Partial<Record<PayStep, string>> = {
  connecting: 'Connecting wallet',
  signing: 'Sign the payment',
  settling: 'Settling payment',
}

export function BuyPanel({ speed, onSpeed, busy, step, error, onBuy }: Props) {
  return (
    <Card variant="panel" className="flex flex-col gap-6">
      <div className="space-y-3">
        <p className="eyebrow">Buy a sealed fortune</p>
        <p className="text-[15px] leading-6 text-soft">
          The ghost seals a claim about a price at a deadline. It cracks open at the deadline. The fee is a few cents of testnet HBAR.
        </p>
      </div>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-edge px-4 text-sm text-soft">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={speed}
          onChange={(e) => onSpeed(e.target.checked)}
          disabled={busy}
        />
        Speed cookie (10 min, demo)
      </label>
      {error && (
        <p role="alert" className="text-sm text-fail">
          {error}
        </p>
      )}
      <Button size="lg" onClick={onBuy} loading={busy} className="w-full lg:w-auto">
        {busy ? (step && STEP_LABEL[step]) || 'Buying' : 'Buy a fortune'}
      </Button>
    </Card>
  )
}
