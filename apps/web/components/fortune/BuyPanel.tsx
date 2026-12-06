import Link from 'next/link'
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
  account: string | null
  configured: boolean
  serverPayer?: boolean
  mock?: boolean
}

const STEP_LABEL: Partial<Record<PayStep, string>> = {
  connecting: 'Connecting wallet',
  signing: 'Sign the payment',
  settling: 'Settling payment',
}

export function BuyPanel({ speed, onSpeed, busy, step, error, onBuy, account, configured, serverPayer = false, mock = false }: Props) {
  const reason = !configured
    ? 'Wallet connect is not set up on this deployment, so a fortune cannot be paid for here.'
    : null
  const usesWallet = configured && !mock && !serverPayer
  return (
    <Card variant="panel" className="flex flex-col gap-6">
      <div className="space-y-3">
        <p className="eyebrow">Buy a sealed fortune</p>
        <p className="text-[15px] leading-6 text-soft">
          The ghost seals a claim about a price at a deadline. It cracks open at the deadline.{' '}
          {mock ? 'This mock purchase uses no HBAR.' : `The fee is paid in testnet HBAR ${serverPayer ? 'by the server payer' : 'from your wallet'}.`}
        </p>
        {reason && (
          <p id="buy-reason" className="text-sm text-muted">
            {reason}
          </p>
        )}
        {configured && !mock && serverPayer && (
          <p className="text-sm text-muted">The server pays the fee. Nothing is signed in your wallet.</p>
        )}
        {usesWallet && account && (
          <p className="text-sm text-muted">
            Paying from <span className="font-mono text-soft">{account}</span>. HashPack asks you to approve the fee.
          </p>
        )}
        {usesWallet && !account && (
          <p className="text-sm text-muted">
            Your wallet pays the fee. HashPack asks you to approve it when you buy, or{' '}
            <Link href="/connect" className="inline-flex min-h-11 items-center text-primary-hover underline underline-offset-4 md:min-h-0">
              connect a wallet first
            </Link>
            .
          </p>
        )}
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
      <Button
        size="lg"
        onClick={onBuy}
        loading={busy}
        disabled={!configured}
        aria-describedby={reason ? 'buy-reason' : undefined}
        className="w-full lg:w-auto"
      >
        {busy ? (step && STEP_LABEL[step]) || 'Buying' : 'Buy a fortune'}
      </Button>

    </Card>
  )
}
