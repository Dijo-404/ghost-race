'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { ApiError, getCurrentRound, getFortune } from '@/lib/api'
import type { Fortune } from '@/lib/api.types'
import { FortuneCard } from '@/components/fortune/FortuneCard'
import { PageHeader } from '@/components/ui/PageHeader'
import { cookieStage, pollDelay } from '@/components/fortune/stage'
import { roundParam } from '@/components/verify/input'

const TICK_MS = 1000
const RETRY_MS = 10_000

export default function FortuneCookiePage() {
  const { id: rawId } = useParams<{ id: string }>()
  const id = roundParam(rawId)
  const [fortune, setFortune] = useState<Fortune | null>(null)
  const [nowMs, setNowMs] = useState<number | null>(null)
  const [error, setError] = useState<{ message: string; hint: string; notFound: boolean } | null>(null)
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
            ? { message: err.message, hint: err.hint, notFound: err.code === 'FORTUNE_NOT_FOUND' }
            : { message: 'Could not load the fortune.', hint: 'Try again in a few seconds.', notFound: false },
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

  if (fortune) {
    return (
      <FortuneCard
        fortune={fortune}
        stage={cookieStage(fortune.state, fortune.outcome?.hit ?? null, Date.parse(fortune.deadline), nowMs ?? 0)}
        nowMs={nowMs}
      />
    )
  }

  return (
    <section className="space-y-8">
      <PageHeader eyebrow="Fortune" title="Fortune cookie" />
      {error ? (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-muted">
            {error.message} {error.hint}
          </p>
          {error.notFound && (
            <Link href="/fortune" className="inline-flex min-h-11 items-center text-sm text-primary-hover underline underline-offset-4">
              Buy a fortune
            </Link>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted">Loading the fortune.</p>
      )}
    </section>
  )
}
