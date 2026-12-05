'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ApiError } from '../../lib/api'
import { env } from '../../lib/env'
import { getPlayerPicks, type PlayerPicks } from '../../lib/picks'
import { subscribeWallet } from '../../lib/wallet'
import { PickCards } from './PickCards'
import { PickTable } from './PickTable'
import { FOCUS } from './PickParts'
import { utcText } from './format'
import { Totals } from './Totals'

type View =
  | { status: 'loading' }
  | { status: 'no-wallet' }
  | { status: 'error'; message: string; hint: string }
  | { status: 'ready'; data: PlayerPicks; asOf: string }

const BUTTON = `inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-sm font-medium ${FOCUS}`
const PRIMARY = `${BUTTON} bg-[#5e6ad2] text-white hover:bg-[#828fff]`
const SECONDARY = `${BUTTON} border border-line bg-panel hover:bg-[#1c1d20]`
const PANEL = 'space-y-4 rounded-xl border border-line bg-panel p-6'

// Mock mode has no wallet to pair with, so the dev account stands in for it.
function accountFor(wallet: string | null): string | null {
  if (wallet) return wallet
  return process.env.NEXT_PUBLIC_USE_MOCK === 'true' && env.devPlayerAccount ? env.devPlayerAccount : null
}

function failure(err: unknown): View {
  if (err instanceof ApiError) return { status: 'error', message: err.message, hint: err.hint }
  return { status: 'error', message: 'Could not load your picks.', hint: 'Try again in a few seconds.' }
}

export function PicksScreen() {
  const [wallet, setWallet] = useState<string | null | undefined>(undefined)
  const [attempt, setAttempt] = useState(0)
  // Keyed by account and attempt, so a result for an old account is never shown for the new one.
  const [result, setResult] = useState<{ key: string; view: View } | null>(null)

  useEffect(() => subscribeWallet((s) => setWallet(s.status === 'connected' ? s.accountId : null)), [])

  const account = wallet === undefined ? undefined : accountFor(wallet)
  const key = `${account}#${attempt}`

  useEffect(() => {
    if (!account) return
    let stopped = false
    const settle = (view: View) => {
      if (!stopped) setResult({ key: `${account}#${attempt}`, view })
    }
    getPlayerPicks(account).then(
      (data) => settle({ status: 'ready', data, asOf: utcText(new Date().toISOString()) }),
      (err: unknown) => settle(failure(err)),
    )
    return () => {
      stopped = true
    }
  }, [account, attempt])

  const view: View =
    account === null ? { status: 'no-wallet' } : result?.key === key ? result.view : { status: 'loading' }

  return (
    <section className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">My picks</h1>
          <p className="max-w-2xl text-sm text-muted">
            Every pick your account made, its outcome and any refund. Each round links to its result and to Verify.
          </p>
        </div>
        {account && (
          <p className="rounded-lg border border-line px-3 py-2 text-sm">
            <span className="text-muted">Account </span>
            <span className="font-mono">{account}</span>
          </p>
        )}
      </header>
      <Body view={view} onRetry={() => setAttempt((n) => n + 1)} />
    </section>
  )
}

function Body({ view, onRetry }: { view: View; onRetry: () => void }) {
  if (view.status === 'loading') return <p className="text-sm text-muted">Loading your picks.</p>

  if (view.status === 'no-wallet') {
    return (
      <div className={PANEL}>
        <h2 className="text-lg font-semibold">Connect a wallet to see your picks</h2>
        <p className="text-sm text-muted">Your wallet is your account. Picks are listed under the account that paid for them.</p>
        <Link href="/connect" className={PRIMARY}>
          Connect a wallet
        </Link>
      </div>
    )
  }

  if (view.status === 'error') {
    return (
      <div role="alert" className={PANEL}>
        <p className="text-sm">{view.message}</p>
        <p className="text-sm text-muted">{view.hint}</p>
        <button type="button" onClick={onRetry} className={SECONDARY}>
          Try again
        </button>
      </div>
    )
  }

  const { data } = view
  return (
    <div className="space-y-6">
      <Totals totals={data.totals} />
      <p className="text-xs text-muted">
        Data as of {view.asOf}. Outcomes and refunds are read from the shared cache of the public Hedera topics. n is the number of picks.
      </p>
      {data.picks.length === 0 ? (
        <div className={PANEL}>
          <h2 className="text-lg font-semibold">No picks yet</h2>
          <p className="text-sm text-muted">Picks you make in a round are listed here with their outcome.</p>
          <Link href="/app" className={PRIMARY}>
            Go to the dashboard
          </Link>
        </div>
      ) : (
        <>
          {data.totals.picks > data.picks.length && (
            <p className="text-sm text-muted">
              Showing the newest {data.picks.length} of {data.totals.picks} picks.
            </p>
          )}
          <PickTable picks={data.picks} />
          <PickCards picks={data.picks} />
        </>
      )}
    </div>
  )
}
