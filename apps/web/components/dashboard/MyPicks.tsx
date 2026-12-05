'use client'

import { useEffect, useState } from 'react'
import { getPlayerPicks, type PlayerPicks } from '@/lib/picks'
import { pickAccount } from '@/lib/picks-account'
import { OutcomePill, RoundLink } from '@/components/picks/PickParts'
import { Button } from '@/components/ui/Button'
import { PANEL } from './panel'

const SHOWN = 3

type Loaded = { account: string; picks: PlayerPicks } | { account: string; failed: true }

export function MyPicks({ account }: { account: string | null }) {
  const shown = pickAccount(account)
  const [loaded, setLoaded] = useState<Loaded | null>(null)

  useEffect(() => {
    if (!shown) return
    let alive = true
    getPlayerPicks(shown).then(
      (picks) => {
        if (alive) setLoaded({ account: shown, picks })
      },
      () => {
        if (alive) setLoaded({ account: shown, failed: true })
      },
    )
    return () => {
      alive = false
    }
  }, [shown])

  return (
    <section aria-labelledby="picks-heading" className={PANEL}>
      <h2 id="picks-heading" className="text-headline text-paper">
        My picks
      </h2>
      {shown ? (
        <>
          <p className="text-sm text-muted">
            Account <span className="font-mono text-soft">{shown}</span>
          </p>
          <Summary loaded={loaded?.account === shown ? loaded : null} />
          <Button href="/picks" variant="secondary" size="md">
            Open my picks
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted">Connect a wallet to see your picks.</p>
          <Button href="/connect" variant="secondary" size="md">
            Sign in
          </Button>
        </>
      )}
    </section>
  )
}

function Summary({ loaded }: { loaded: Loaded | null }) {
  if (loaded === null) return <p className="text-sm text-muted">Loading your picks.</p>
  if ('failed' in loaded) return <p className="text-sm text-muted">Could not load your picks. Open my picks to try again.</p>
  const { totals, picks } = loaded.picks
  if (picks.length === 0) return <p className="text-sm text-muted">No picks yet. Picks you make in a round are listed here.</p>
  return (
    <>
      <p className="font-mono text-xs text-faint">
        {`n = ${totals.picks} · ${totals.wins} won · ${totals.losses} lost`}
      </p>
      <ul className="flex flex-col gap-3">
        {picks.slice(0, SHOWN).map((pick) => (
          <li key={`${pick.roundId}-${pick.paymentTx}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <RoundLink roundId={pick.roundId} className="inline-flex min-h-11 items-center text-primary-hover underline underline-offset-4 md:min-h-0" />
            <span className="font-mono text-soft">{pick.choice}</span>
            <OutcomePill outcome={pick.outcome} />
          </li>
        ))}
      </ul>
    </>
  )
}
