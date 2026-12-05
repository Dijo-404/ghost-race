'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getCurrentRound, getPrices } from '@/lib/api'
import type { Choice, CurrentRound, Prices } from '@/lib/api.types'
import { loadPanels, type Panels } from '@/lib/dashboard'
import { env } from '@/lib/env'
import { payEntry } from '@/lib/pay'
import { connectWallet, getWalletSession, subscribeWallet } from '@/lib/wallet'
import { Dashboard } from '@/components/dashboard/Dashboard'
import {
  createPicker,
  currentOwner,
  loadRound,
  noticeOf,
  pickView,
  readLocks,
  recordPick,
  resolvePlayer,
  writeLocks,
  type Notice,
  type PickBook,
} from '@/components/race/state'
import { PageHeader } from '@/components/ui/PageHeader'

const POLL_MS = 5000
const PANEL_MS = 30000
const TICK_MS = 1000

function walletDeps() {
  return {
    session: getWalletSession,
    walletConfigured: Boolean(env.walletConnectProjectId),
    devAccount: env.devPlayerAccount,
    useMock: env.useMock,
  }
}

const choose = createPicker({
  payEntry,
  player: () => resolvePlayer({ ...walletDeps(), connect: connectWallet }),
})

const readAccount = () => getWalletSession()?.accountId ?? null

export default function AppPage() {
  const router = useRouter()
  const account = useSyncExternalStore(subscribeWallet, readAccount, () => null)
  const owner = currentOwner(walletDeps())
  const [round, setRound] = useState<CurrentRound | null>(null)
  const [samples, setSamples] = useState<Prices['samples'] | null>(null)
  const [error, setError] = useState<Notice | null>(null)
  const [nowMs, setNowMs] = useState<number | null>(null)
  const [picks, setPicks] = useState<PickBook>(readLocks)
  const [panels, setPanels] = useState<Panels | null>(null)
  const offset = useRef(0)
  const roundId = round?.id

  useEffect(() => {
    if (roundId) writeLocks(picks, roundId)
  }, [picks, roundId])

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
    async function loadSide() {
      const loaded = await loadPanels()
      if (alive) setPanels(loaded)
    }
    load()
    loadSide()
    const poll = setInterval(load, POLL_MS)
    const sidePoll = setInterval(loadSide, PANEL_MS)
    const tick = setInterval(() => setNowMs(Date.now() + offset.current), TICK_MS)
    return () => {
      alive = false
      clearInterval(poll)
      clearInterval(sidePoll)
      clearInterval(tick)
    }
  }, [])

  function onPick(current: CurrentRound, choice: Choice) {
    // Each report carries the owner fixed when the player resolved, so a result lands under the account that paid.
    void choose(current, choice, (picked, view) => setPicks((prev) => recordPick(prev, current.id, picked, view)))
  }

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Dashboard" title="Overview" description="The current round, your picks, the ghost and the system." />
      <Dashboard
        round={round}
        samples={samples}
        nowMs={nowMs}
        error={error}
        pick={pickView(picks, round, owner)}
        onPick={(choice) => round && onPick(round, choice)}
        onSit={() => router.push('/live')}
        account={account}
        panels={panels}
      />
    </div>
  )
}
