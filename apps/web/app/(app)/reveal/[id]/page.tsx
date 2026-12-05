'use client'

import { useParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { RevealCard } from '@/components/reveal/RevealCard'
import { PageHeader } from '@/components/ui/PageHeader'
import { needsPoll } from '@/components/reveal/verdict'
import { roundParam } from '@/components/verify/input'
import { ApiError, getRound } from '@/lib/api'
import type { Round } from '@/lib/api.types'
import { subscribeWallet } from '@/lib/wallet'

const POLL_MS = 5000

export default function RevealPage() {
  const { id: rawId } = useParams<{ id: string }>()
  const id = roundParam(rawId)
  const [round, setRound] = useState<Round | null>(null)
  const [error, setError] = useState<{ message: string; hint: string } | null>(null)
  const [nowMs, setNowMs] = useState<number | null>(null)
  const [accountId, setAccountId] = useState<string | null>(null)

  useEffect(
    () =>
      subscribeWallet((s) => {
        setAccountId(s.status === 'connected' ? s.accountId : null)
      }),
    [],
  )

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function load() {
      let next: Round | null = null
      let retry = true
      try {
        next = await getRound(id)
        if (stopped) return
        setRound(next)
        setError(null)
      } catch (err) {
        if (stopped) return
        retry = !(err instanceof ApiError && err.status === 404)
        setError(
          err instanceof ApiError
            ? { message: err.message, hint: err.hint }
            : { message: 'Could not load the round.', hint: 'Try again.' },
        )
      }
      setNowMs(Date.now())
      if (retry && (next === null || needsPoll(next, accountId))) {
        timer = setTimeout(load, POLL_MS)
      }
    }

    load()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [id, accountId])

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Result" title="Reveal" description={round ? `Round ${round.id}` : undefined} />
      {round ? (
        <RevealCard round={round} accountId={accountId} nowMs={nowMs} />
      ) : error ? (
        <p className="text-sm">
          {error.message} {error.hint}
        </p>
      ) : (
        <p className="text-sm text-muted">Loading the round.</p>
      )}
      {round && error && <p className="text-sm text-muted">{error.message} {error.hint}</p>}
    </div>
  )
}
