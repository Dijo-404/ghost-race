'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getCurrentRound, getPrices } from '@/lib/api'
import type { Choice, CurrentRound, Prices } from '@/lib/api.types'
import { loadPanels, type Panels } from '@/lib/dashboard'
import { env } from '@/lib/env'
import { payEntry } from '@/lib/pay'
import { markSeen } from '@/lib/session'
import { connectWallet, getWalletSession, subscribeWallet } from '@/lib/wallet'
import { Dashboard } from '@/components/dashboard/Dashboard'
import { getBook, NO_PICKS, recordReport, subscribeBook } from '@/components/race/book'
import type { PickView } from '@/components/race/RaceHome'
import {
  createPicker,
  currentOwner,
  loadRound,
  noticeOf,
  pickShown,
  resolvePlayer,
  type Notice,
} from '@/components/race/state'
import { PageHeader } from '@/components/ui/PageHeader'

const POLL_MS = 5000
const PANEL_MS = 30000
const TICK_MS = 1000
const RESTORE_MS = 3000
const BUSY_MS = 5000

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
  book: getBook,
  owner: () => currentOwner(walletDeps()),
})

const readAccount = () => getWalletSession()?.accountId ?? null

export default function AppPage() {
  const router = useRouter()
  const account = useSyncExternalStore(subscribeWallet, readAccount, () => null)
  const picks = useSyncExternalStore(subscribeBook, getBook, () => NO_PICKS)
  const owner = currentOwner(walletDeps())
  const [round, setRound] = useState<CurrentRound | null>(null)
  const [samples, setSamples] = useState<Prices['samples'] | null>(null)
  const [error, setError] = useState<Notice | null>(null)
  const [nowMs, setNowMs] = useState<number | null>(null)
  const [panels, setPanels] = useState<Panels | null>(null)
  const [restoring, setRestoring] = useState(true)
  const [busy, setBusy] = useState<{ owner: string | null; view: PickView } | null>(null)
  const offset = useRef(0)
  const hadAccount = useRef(false)

  useEffect(() => {
    const timer = setTimeout(() => setRestoring(false), RESTORE_MS)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (account) markSeen(account)
  }, [account])

  useEffect(() => {
    if (account) hadAccount.current = true
    else if (hadAccount.current) setRestoring(false)
  }, [account])

  useEffect(() => {
    if (!busy) return
    const timer = setTimeout(() => setBusy(null), BUSY_MS)
    return () => clearTimeout(timer)
  }, [busy])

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
    void choose(current, choice, (picked, view, transient) => {
      if (transient) {
        setBusy({ owner: picked, view })
        return
      }
      setBusy(null)
      recordReport(current.id, picked, view)
    })
  }

  const notice = busy && busy.owner === owner ? busy.view : null

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Dashboard" title="Overview" description="The current round, your picks, the ghost and the system." />
      <Dashboard
        round={round}
        samples={samples}
        nowMs={nowMs}
        error={error}
        pick={notice ?? pickShown(picks, round, owner, restoring)}
        onPick={(choice) => round && onPick(round, choice)}
        onSit={() => router.push('/live')}
        account={account}
        panels={panels}
      />
    </div>
  )
}
