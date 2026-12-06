'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { disconnectWallet, getWalletSession, subscribeWallet } from '@/lib/wallet'
import { Button } from '@/components/ui/Button'

function readAccount(): string | null {
  return getWalletSession()?.accountId ?? null
}

export function WalletChip() {
  const account = useSyncExternalStore(subscribeWallet, readAccount, () => null)
  const [open, setOpen] = useState(false)
  const [openedFor, setOpenedFor] = useState(account)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const signIn = useRef<HTMLDivElement>(null)
  const signedOut = useRef(false)

  if (openedFor !== account) {
    setOpenedFor(account)
    setOpen(false)
  }

  useEffect(() => {
    if (account || !signedOut.current) return
    signedOut.current = false
    signIn.current?.querySelector('a')?.focus()
  }, [account])

  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open])

  if (!account) {
    return (
      <div ref={signIn}>
        <Button href="/connect" variant="secondary" size="md">
          Sign in
        </Button>
      </div>
    )
  }

  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          setOpen(false)
          toggle.current?.focus()
        }
      }}
      onBlur={(e) => {
        const next = e.relatedTarget
        if (next instanceof Node && !e.currentTarget.contains(next)) setOpen(false)
      }}
    >
      <button
        ref={toggle}
        type="button"
        aria-expanded={open}
        aria-controls="account-menu"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-edge-strong bg-surface-2 px-3 font-mono text-xs text-soft hover:bg-surface-3"
      >
        <span aria-hidden="true" className="size-1.5 rounded-full bg-win" />
        <span className="tnum max-w-[12ch] truncate sm:max-w-none">{account}</span>
      </button>
      {open && (
        <div id="account-menu" className="absolute right-0 top-full z-20 mt-2 flex min-w-44 flex-col gap-2 rounded-lg border border-edge-strong bg-surface-2 p-3">
          <Button
            variant="secondary"
            size="md"
            onClick={() => {
              setOpen(false)
              signedOut.current = true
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
