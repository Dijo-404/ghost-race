'use client'

import { useParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { ApiError } from '@/lib/api'
import { PageHeader } from '@/components/ui/PageHeader'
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
        if (!stopped) {
          const message = err instanceof Error ? err.message : 'Could not load the round.'
          const hint = err instanceof ApiError ? err.hint : message.startsWith('Not a round ID') ? 'Use a round ID such as r-2026-12-05T10:40Z.' : 'Try again in a few seconds.'
          setError(`${message} ${hint}`)
        }
      })
    return () => {
      stopped = true
    }
  }, [id])

  const roundId = roundParam(id)
  const header = (
    <PageHeader
      eyebrow="Replay"
      title="Round replay"
      description={<span className="break-all font-mono text-sm">{roundId}</span>}
    />
  )
  if (error) return <div className="flex flex-col gap-6">{header}<p role="alert" className="text-sm text-paper">{error}</p></div>
  if (!input) return <div className="flex flex-col gap-6">{header}<p className="text-sm text-muted">Loading the round from the Mirror Node…</p></div>
  if (input.result === null) {
    return <div className="flex flex-col gap-6">{header}<p className="text-sm text-muted">This round has no result on HCS yet. The replay opens when it finishes.</p></div>
  }
  return (
    <div className="flex flex-col gap-6">
      {header}
      <Replay input={input} />
    </div>
  )
}
