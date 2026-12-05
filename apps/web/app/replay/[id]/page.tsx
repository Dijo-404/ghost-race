'use client'

import { useParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Replay } from '@/components/replay/Replay'
import { loadReplay } from '@/components/replay/source'
import type { ReplayInput } from '@/components/replay/timeline'
import { roundParam } from '@/components/verify/input'

export default function ReplayPage() {
  const { id } = useParams<{ id: string }>()
  const [input, setInput] = useState<ReplayInput | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let stopped = false
    loadReplay(roundParam(id))
      .then((r) => {
        if (!stopped) setInput(r)
      })
      .catch((err) => {
        if (!stopped) setError(err instanceof Error ? err.message : 'Could not load the round.')
      })
    return () => {
      stopped = true
    }
  }, [id])

  if (error) return <p role="alert" className="text-sm">{error}</p>
  if (!input) return <p className="text-sm text-muted">Loading the round from the Mirror Node…</p>
  if (input.result === null) {
    return <p className="text-sm text-muted">This round has no result on HCS yet. The replay opens when it finishes.</p>
  }
  return (
    <div className="flex flex-col gap-6">
      <header className="space-y-2 border-b border-line pb-6">
        <h1 className="text-2xl font-semibold tracking-tight lg:text-4xl">Round replay</h1>
        <p className="break-all font-mono text-sm text-muted">{roundParam(id)}</p>
      </header>
      <Replay input={input} />
    </div>
  )
}
