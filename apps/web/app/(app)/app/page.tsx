'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { getCurrentRound, getPrices } from '@/lib/api'
import type { Choice, CurrentRound, Prices } from '@/lib/api.types'
import { env } from '@/lib/env'
import { payEntry } from '@/lib/pay'
import { connectWallet, getWalletSession } from '@/lib/wallet'
import { RaceHome } from '@/components/race/RaceHome'
import { createPicker, loadRound, noticeOf, pickView, resolvePlayer, type Notice, type PickState } from '@/components/race/state'

const POLL_MS = 5000
const TICK_MS = 1000

const choose = createPicker({
  payEntry,
  player: () =>
    resolvePlayer({
      session: getWalletSession,
      connect: connectWallet,
      walletConfigured: Boolean(env.walletConnectProjectId),
      devAccount: env.devPlayerAccount,
      useMock: env.useMock,
    }),
})

export default function RacePage() {
  const router = useRouter()
  const [round, setRound] = useState<CurrentRound | null>(null)
  const [samples, setSamples] = useState<Prices['samples'] | null>(null)
  const [error, setError] = useState<Notice | null>(null)
  const [nowMs, setNowMs] = useState<number | null>(null)
  const [pick, setPick] = useState<PickState | null>(null)
  const offset = useRef(0)

  useEffect(() => {
    let alive = true
    async function load() {
      try {
        const loaded = await loadRound({ getCurrentRound, getPrices: () => getPrices(), now: () => Date.now() })
        if (!alive) return
        offset.current = loaded.offset
        setRound(loaded.round)
        setSamples(loaded.samples)
        setError(null)
      } catch (err) {
        if (!alive) return
        setError(noticeOf(err, { message: 'Could not load the round.', hint: 'Try again in a few seconds.' }))
      }
    }
    load()
    const poll = setInterval(load, POLL_MS)
    const tick = setInterval(() => setNowMs(Date.now() + offset.current), TICK_MS)
    return () => {
      alive = false
      clearInterval(poll)
      clearInterval(tick)
    }
  }, [])

  function onPick(current: CurrentRound, choice: Choice) {
    void choose(current, choice, (p) => setPick({ ...p, roundId: current.id }))
  }

  return (
    <RaceHome
      round={round}
      samples={samples}
      nowMs={nowMs}
      error={error}
      pick={pickView(pick, round)}
      onPick={(choice) => round && onPick(round, choice)}
      onSit={() => router.push('/live')}
    />
  )
}
