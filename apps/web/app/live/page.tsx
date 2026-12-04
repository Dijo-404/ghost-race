'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { getCurrentRound, getPrices, getRound } from '@/lib/api'
import { getWalletSession } from '@/lib/wallet'
import { RaceView } from '@/components/live/RaceView'
import { startRacePoll } from '@/components/live/poll'
import type { LiveView } from '@/components/live/race'

const TICK_MS = 1000

// shortcut: the wallet stub throws until #48 lands, drop the catch then
function accountId(): string | null {
  try {
    return getWalletSession()?.accountId ?? null
  } catch {
    return null
  }
}

export default function LivePage() {
  const router = useRouter()
  const [view, setView] = useState<LiveView | null>(null)
  const [error, setError] = useState<{ message: string; hint: string } | null>(null)
  const [nowMs, setNowMs] = useState<number | null>(null)
  const offset = useRef(0)

  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now() + offset.current), TICK_MS)
    return () => clearInterval(tick)
  }, [])

  useEffect(
    () =>
      startRacePoll(
        { getCurrentRound, getRound, getPrices, account: accountId, now: () => Date.now() },
        {
          view: setView,
          error: setError,
          clock: (ms) => {
            offset.current = ms
          },
          route: (path) => router.replace(path),
        },
      ),
    [router],
  )

  return <RaceView view={view} nowMs={nowMs} error={error} />
}
