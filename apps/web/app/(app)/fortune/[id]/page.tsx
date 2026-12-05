'use client'

import { useParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { ApiError, getCurrentRound, getFortune } from '@/lib/api'
import type { Fortune } from '@/lib/api.types'
import { FortuneCard } from '@/components/fortune/FortuneCard'
import { cookieStage, pollDelay } from '@/components/fortune/stage'
import { roundParam } from '@/components/verify/input'

const TICK_MS = 1000
const RETRY_MS = 10_000

export default function FortuneCookiePage() {
  const { id: rawId } = useParams<{ id: string }>()
  const id = roundParam(rawId)
  const [fortune, setFortune] = useState<Fortune | null>(null)
  const [nowMs, setNowMs] = useState<number | null>(null)
  const [error, setError] = useState<{ message: string; hint: string } | null>(null)
  const offset = useRef(0)

  useEffect(() => {
    getCurrentRound()
      .then((cur) => {
        const server = Date.parse(cur.serverTime)
        if (Number.isFinite(server)) offset.current = server - Date.now()
      })
      .catch(() => {})
    const tick = setInterval(() => setNowMs(Date.now() + offset.current), TICK_MS)
    return () => clearInterval(tick)
  }, [])

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined

    async function load() {
      let next = RETRY_MS
      try {
        const f = await getFortune(id)
        if (!alive) return
        setFortune(f)
        setError(null)
        const delay = pollDelay(f, Date.now() + offset.current)
        if (delay === null) return
        next = delay
      } catch (err) {
        if (!alive) return
        setError(
          err instanceof ApiError
            ? { message: err.message, hint: err.hint }
            : { message: 'Could not load the fortune.', hint: 'Try again in a few seconds.' },
        )
        if (err instanceof ApiError && err.code === 'FORTUNE_NOT_FOUND') return
      }
      timer = setTimeout(load, next)
    }

    load()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [id])

  return (
    <>
      {error && (
        <p role="alert" className="mb-4 text-sm text-muted">
          {error.message} {error.hint}
        </p>
      )}
      {fortune ? (
        <FortuneCard
          fortune={fortune}
          stage={cookieStage(fortune.state, fortune.outcome?.hit ?? null, Date.parse(fortune.deadline), nowMs ?? 0)}
          nowMs={nowMs}
        />
      ) : (
        !error && <p className="text-sm text-muted">Loading the fortune.</p>
      )}
    </>
  )
}
