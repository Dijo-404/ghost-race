'use client'

import { useState, useSyncExternalStore } from 'react'
import { disconnectWallet, getWalletSession, subscribeWallet } from '@/lib/wallet'
import { Button } from '@/components/ui/Button'

function readAccount(): string | null {
  return getWalletSession()?.accountId ?? null
}

export function WalletChip() {
  const account = useSyncExternalStore(subscribeWallet, readAccount, () => null)
  const [open, setOpen] = useState(false)

  if (!account) {
    return (
      <Button href="/connect" variant="secondary" size="md">
        Sign in
      </Button>
    )
  }

  return (
    <div
      className="relative"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false)
      }}
      onBlur={(e) => {
        const next = e.relatedTarget
        if (!(next instanceof Node) || !e.currentTarget.contains(next)) setOpen(false)
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls="account-menu"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-edge-strong bg-surface-2 px-3 font-mono text-xs text-soft hover:bg-surface-3 md:min-h-10"
      >
        <span aria-hidden="true" className="size-1.5 rounded-full bg-win" />
        <span className="tnum">{account}</span>
      </button>
      {open && (
        <div id="account-menu" className="absolute right-0 top-full z-20 mt-2 flex min-w-44 flex-col gap-2 rounded-lg border border-edge-strong bg-surface-2 p-3">
          <Button
            variant="secondary"
            size="md"
            onClick={() => {
              setOpen(false)
              void disconnectWallet()
            }}
          >
            Sign out
          </Button>
        </div>
      )}
    </div>
  )
}
