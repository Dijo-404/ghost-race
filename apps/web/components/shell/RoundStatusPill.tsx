'use client'

import { useEffect, useRef, useState } from 'react'
import { getCurrentRound } from '@/lib/api'
import type { CurrentRound } from '@/lib/api.types'
import { StatusPill } from '@/components/ui/Badge'
import { roundPill, serverOffset } from './roundStatus'

const POLL_MS = 15_000
const TICK_MS = 1_000

export function RoundStatusPill() {
  const [round, setRound] = useState<CurrentRound | null>(null)
  const offset = useRef(0)
  const [nowMs, setNowMs] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    async function load() {
      try {
        const next = await getCurrentRound()
        if (!alive) return
        offset.current = serverOffset(next.serverTime, Date.now())
        setRound(next)
        setNowMs(Date.now() + offset.current)
        setFailed(false)
      } catch {
        if (alive) setFailed(true)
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

  if (failed) {
    return (
      <StatusPill tone="warn" dot={false}>
        API unreachable
      </StatusPill>
    )
  }
  if (!round) {
    return <StatusPill tone="neutral">Round loading</StatusPill>
  }

  const pill = roundPill(round, nowMs)
  const live = round.state === 'entry' || round.state === 'racing'
  return (
    <StatusPill tone={pill.tone} pulse={live}>
      <span>{pill.label}</span>
      {pill.countdown ? <span className="hidden tnum text-muted sm:inline">{pill.countdown}</span> : null}
    </StatusPill>
  )
}
