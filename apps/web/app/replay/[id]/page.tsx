'use client'

import { useParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Replay } from '@/components/replay/Replay'
import { roundParam } from '@/components/verify/input'
import { ApiError, getRound } from '@/lib/api'
import type { Round } from '@/lib/api.types'

const DONE = new Set(['closed', 'revealed', 'void'])

export default function ReplayPage() {
  const { id } = useParams<{ id: string }>()
  const [round, setRound] = useState<Round | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let stopped = false
    getRound(roundParam(id))
      .then((r) => {
        if (!stopped) setRound(r)
      })
      .catch((err) => {
        if (!stopped) setError(err instanceof ApiError ? err.message : 'Could not load the round.')
      })
    return () => {
      stopped = true
    }
  }, [id])

  if (error) return <p role="alert" className="text-sm">{error}</p>
  if (!round) return <p className="text-sm text-muted">Loading the round…</p>
  if (!DONE.has(round.state)) {
    return <p className="text-sm text-muted">This round is still running. The replay opens when it finishes.</p>
  }
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Round replay</h1>
      <Replay round={round} />
    </div>
  )
}
