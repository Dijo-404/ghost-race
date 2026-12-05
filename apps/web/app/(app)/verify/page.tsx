'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { getRecentRounds } from '@/lib/rounds'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { Skeleton } from '@/components/ui/Skeleton'

type Status = 'loading' | 'empty' | 'failed'

export default function VerifyIndexPage() {
  const router = useRouter()
  const [status, setStatus] = useState<Status>('loading')

  useEffect(() => {
    let alive = true
    getRecentRounds(50)
      .then((rounds) => {
        if (!alive) return
        const scored = rounds.find((round) => round.result !== null)
        if (scored) router.replace(`/verify/${encodeURIComponent(scored.id)}`)
        else setStatus('empty')
      })
      .catch(() => {
        if (alive) setStatus('failed')
      })
    return () => {
      alive = false
    }
  }, [router])

  const header = <PageHeader eyebrow="Proof" title="Verify" />
  if (status === 'loading') {
    return (
      <div className="flex flex-col gap-8">
        {header}
        <Skeleton label="Finding the latest scored round" className="h-24 w-full" />
      </div>
    )
  }
  if (status === 'failed') {
    return (
      <div className="flex flex-col gap-8">
        {header}
        <EmptyState title="Could not load rounds">
          The API did not answer. Try again in a few seconds.
        </EmptyState>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-8">
      {header}
      <EmptyState
        title="No scored rounds yet"
        action={
          <Button href="/app" variant="secondary">
            Go to the dashboard
          </Button>
        }
      >
        A round is verifiable once it has been revealed and scored.
      </EmptyState>
    </div>
  )
}
