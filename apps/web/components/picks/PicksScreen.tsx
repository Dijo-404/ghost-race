'use client'

import { useEffect, useState } from 'react'
import { ApiError } from '../../lib/api'
import { env } from '../../lib/env'
import { getPlayerPicks, type PlayerPicks } from '../../lib/picks'
import { subscribeWallet } from '../../lib/wallet'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { PageHeader } from '../ui/PageHeader'
import { PickCards } from './PickCards'
import { PickTable } from './PickTable'
import { utcText } from './format'
import { Totals } from './Totals'

type View =
  | { status: 'loading' }
  | { status: 'no-wallet' }
  | { status: 'error'; message: string; hint: string }
  | { status: 'ready'; data: PlayerPicks; asOf: string }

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
      <PageHeader
        eyebrow="Player"
        title="My picks"
        description="Every pick your account made, its outcome and any refund. Each round links to its result and to Verify."
        actions={
          account && (
            <p className="rounded-lg border border-edge px-3 py-2 text-sm">
              <span className="text-muted">Account </span>
              <span className="font-mono text-soft">{account}</span>
            </p>
          )
        }
      />
      <Body view={view} onRetry={() => setAttempt((n) => n + 1)} />
    </section>
  )
}

function Body({ view, onRetry }: { view: View; onRetry: () => void }) {
  if (view.status === 'loading') return <p className="text-sm text-muted">Loading your picks.</p>

  if (view.status === 'no-wallet') {
    return (
      <Card variant="panel" className="space-y-4">
        <h2 className="text-headline text-paper">Connect a wallet to see your picks</h2>
        <p className="text-sm text-muted">Your wallet is your account. Picks are listed under the account that paid for them.</p>
        <div>
          <Button href="/connect">Connect a wallet</Button>
        </div>
      </Card>
    )
  }

  if (view.status === 'error') {
    return (
      <Card variant="panel" role="alert" className="space-y-4">
        <p className="text-sm text-paper">{view.message}</p>
        <p className="text-sm text-muted">{view.hint}</p>
        <div>
          <Button variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        </div>
      </Card>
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
        <Card variant="panel" className="space-y-4">
          <h2 className="text-headline text-paper">No picks yet</h2>
          <p className="text-sm text-muted">Picks you make in a round are listed here with their outcome.</p>
          <div>
            <Button href="/app">Go to the dashboard</Button>
          </div>
        </Card>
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
