'use client'

import { useSyncExternalStore } from 'react'
import { getWalletSession, subscribeWallet } from '@/lib/wallet'
import { Button } from '@/components/ui/Button'

function readAccount(): string | null {
  return getWalletSession()?.accountId ?? null
}

export function WalletChip() {
  const account = useSyncExternalStore(subscribeWallet, readAccount, () => null)

  if (!account) {
    return (
      <Button href="/connect" variant="secondary" size="md">
        Sign in
      </Button>
    )
  }

  return (
    <span
      aria-label={`Connected account ${account}`}
      className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-edge-strong bg-surface-2 px-3 font-mono text-xs text-soft md:min-h-10"
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-win" />
      <span className="tnum">{account}</span>
    </span>
  )
}
