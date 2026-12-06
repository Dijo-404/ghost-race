'use client'

import Link from 'next/link'
import { useMemo, useRef, type MouseEvent, type PointerEvent } from 'react'
import type { Choice, CurrentRound, HcsRef, RoundState } from '../../lib/api.types'
import { PriceChart } from '../chart/PriceChart'
import { Button } from '../ui/Button'
import { NewTab } from '../ui/NewTab'
import { ChartWindow } from '../ui/ChartWindow'
import { countdownParts, hbarFromTinybar, sealedAgo } from './format'
import { priceSeries, type Samples } from './state'
import { swipeChoice } from './swipe'

// paid: HBAR left the wallet. locked: the account already holds this round, so it takes no further picks.
// release: the payment was not taken, so a sending lock may be let go.
export type PickView = {
  status: 'idle' | 'sending' | 'sent' | 'failed'
  message?: string
  hint?: string
  paid?: boolean
  locked?: boolean
  release?: boolean
  needsWallet?: boolean
}

export type RaceHomeProps = {
  round: CurrentRound | null
  samples: Samples | null
  nowMs: number | null
  error: { message: string; hint: string } | null
  pick: PickView
  onPick: (choice: Choice) => void
  onSit: () => void
}

const NOT_OPEN: Partial<Record<RoundState, string>> = {
  sealed: 'Picks open when the round enters its entry window.',
  racing: 'Entry is closed. The race is running.',
  closed: 'Entry is closed. Waiting for the reveal.',
  revealed: 'Entry is closed. This round is settled.',
  void: 'Entry is closed. This round was void and entries are refunded.',
}

const TARGET_CLASS = 'w-full'

function countdownFor(round: CurrentRound): { label: string; at: string } | null {
  if (round.state === 'sealed') return { label: 'Opens in', at: round.opensAt }
  if (round.state === 'entry') return { label: 'Entry closes in', at: round.entryClosesAt }
  if (round.state === 'racing') return { label: 'Race ends in', at: round.closesAt }
  return null
}

function clock(parts: { minutes: number; seconds: number } | null): string {
  if (!parts) return '--:--'
  return `${String(parts.minutes).padStart(2, '0')}:${String(parts.seconds).padStart(2, '0')}`
}

export function RaceHome({ round, samples, nowMs, error, pick, onPick, onSit }: RaceHomeProps) {
  const start = useRef<{ x: number; y: number } | null>(null)
  // A drag that ends on a target makes the browser also fire click there, so the swipe must not act twice.
  const swiped = useRef(false)
  const open = round?.state === 'entry' && !pick.paid && !pick.locked && pick.status !== 'sending' && pick.status !== 'sent'
  const quotePrice = round?.openQuote?.price
  // Depends on the round and samples only, not the clock, so the chart does not redraw every tick.
  const price = useMemo(() => priceSeries(samples, round?.openQuote ?? null), [samples, round?.openQuote])

  function onDown(e: PointerEvent<HTMLDivElement>) {
    swiped.current = false
    start.current = { x: e.clientX, y: e.clientY }
  }

  function onUp(e: PointerEvent<HTMLDivElement>) {
    const from = start.current
    start.current = null
    if (!from) return
    const choice = swipeChoice(e.clientX - from.x, e.clientY - from.y)
    if (!choice) return
    swiped.current = true
    if (choice === 'SIT') onSit()
    else if (open) onPick(choice)
  }

  function skipSwipeClick(e: MouseEvent<HTMLElement>): boolean {
    if (!swiped.current) return false
    swiped.current = false
    e.preventDefault()
    return true
  }

  return (
    <section aria-labelledby="round-heading" className="space-y-6 rounded-2xl border border-edge bg-surface-2 p-6">
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div className="min-w-0 space-y-2">
          <h2 id="round-heading" className="text-headline text-paper">
            Current round
          </h2>
          {round && <p className="break-all font-mono text-xs text-muted">{round.id}</p>}
        </div>
        {round && <Countdown round={round} nowMs={nowMs} />}
      </div>
      {error && (
        <p role="alert" className="text-sm text-muted">
          {error.message} {error.hint}
        </p>
      )}
      {!round && !error && <p className="text-sm text-muted">Loading the round.</p>}
      {round && (
        <>
          <p className="font-mono text-[13px] text-soft">{round.commit ? <SealedBadge commit={round.commit} nowMs={nowMs} /> : 'Ghost sealing'}</p>
          <ChartWindow title="price.window" summary={chartSummary(quotePrice, samples)}>
            <PriceChart price={price} height={220} ariaLabel="Opening price for this round" />
          </ChartWindow>
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-sm">
            <p className="text-muted">{quotePrice ? `Opening price ${quotePrice} USDC` : 'Opening price not yet quoted'}</p>
            <p className="text-muted">{`Entry fee ${hbarFromTinybar(round.entryFeeTinybar)}`}</p>
          </div>
          <div className="touch-none space-y-3" onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => (start.current = null)}>
            <div className="grid min-h-[88px] grid-cols-3 gap-3">
              <Button variant="secondary" size="lg" className={TARGET_CLASS} disabled={!open} onClick={(e) => !skipSwipeClick(e) && onPick('UP')}>
                UP
              </Button>
              <Button variant="secondary" size="lg" className={TARGET_CLASS} disabled={!open} onClick={(e) => !skipSwipeClick(e) && onPick('DOWN')}>
                DOWN
              </Button>
              <Button href="/live" variant="secondary" size="lg" className={TARGET_CLASS} onClick={skipSwipeClick}>
                SIT
              </Button>
            </div>
          </div>
          <Status round={round} pick={pick} />
        </>
      )}
    </section>
  )
}

function chartSummary(quotePrice: string | undefined, samples: Samples | null): string {
  const count = samples?.length ?? 0
  if (!quotePrice && count === 0) return 'No price samples yet.'
  return `Opening price ${quotePrice ?? 'not quoted'} USDC. ${count} price samples in the last hour.`
}

function Countdown({ round, nowMs }: { round: CurrentRound; nowMs: number | null }) {
  const countdown = countdownFor(round)
  if (!countdown) {
    return <p className="text-sm text-muted">{round.state === 'closed' ? 'Waiting for the reveal.' : 'Round settled.'}</p>
  }
  const parts = nowMs === null ? null : countdownParts(Date.parse(countdown.at) - nowMs)
  return (
    <div className="space-y-1 text-right">
      <p className="text-sm text-muted">{countdown.label}</p>
      <p className="text-display-md tnum text-paper">{clock(parts)}</p>
    </div>
  )
}

function SealedBadge({ commit, nowMs }: { commit: HcsRef; nowMs: number | null }) {
  const age = nowMs === null ? '--:--' : sealedAgo(commit.consensusTimestamp, nowMs)
  const label = `Ghost sealed ${age} ago`
  if (!commit.url.startsWith('https://')) return <>{label}</>
  return (
    <a href={commit.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4 md:min-h-0">
      {label}
      <NewTab />
    </a>
  )
}

function Status({ round, pick }: { round: CurrentRound; pick: PickView }) {
  if (pick.status === 'sending') return <p className="text-sm text-muted">{pick.message ?? 'Sending your pick.'}</p>
  if (pick.status === 'sent') {
    return (
      <p className="text-sm">
        Pick received, settling.{' '}
        <Link href="/live" className="inline-flex min-h-11 items-center underline underline-offset-4 md:min-h-0">
          Watch the race
        </Link>
      </p>
    )
  }
  if (pick.status === 'failed') {
    return (
      <p role="alert" className="text-sm">
        {pick.message} {pick.hint}
        {pick.needsWallet && (
          <>
            {' '}
            <Link href="/onboarding" className="inline-flex min-h-11 items-center underline underline-offset-4 md:min-h-0">
              Open onboarding
            </Link>
          </>
        )}
      </p>
    )
  }
  if (round.state === 'entry') return <p className="text-sm">Entry is open. Pick UP or DOWN. On a phone, swipe up for UP, down for DOWN, left to watch.</p>
  return <p className="text-sm text-muted">{NOT_OPEN[round.state]}</p>
}
