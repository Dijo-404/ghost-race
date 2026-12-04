'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { ApiError, getCurrentRound } from '@/lib/api'
import { getWalletSession } from '@/lib/wallet'
import { RaceView } from '@/components/live/RaceView'
import { readRace, type LiveView } from '@/components/live/race'

const POLL_MS = 3000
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

  useEffect(() => {
    let alive = true
    let id: string | null = null
    let timer: ReturnType<typeof setTimeout> | undefined

    async function load() {
      try {
        if (id === null) {
          const cur = await getCurrentRound()
          if (!alive) return
          id = cur.id
          offset.current = Date.parse(cur.serverTime) - Date.now()
        }
        const step = await readRace(id, accountId())
        if (!alive) return
        if (step.kind === 'reveal') {
          router.replace(`/reveal/${id}`)
          return
        }
        setView(step.view)
        setError(null)
        if (!step.poll) {
          if (step.view.round.state !== 'sealed') return
          id = null
        }
      } catch (err) {
        if (!alive) return
        setError(
          err instanceof ApiError
            ? { message: err.message, hint: err.hint }
            : { message: 'Could not load the race.', hint: 'Try again in a few seconds.' },
        )
      }
      timer = setTimeout(load, POLL_MS)
    }

    load()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [router])

  return <RaceView view={view} nowMs={nowMs} error={error} />
}
