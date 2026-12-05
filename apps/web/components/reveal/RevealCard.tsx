'use client'

import { useState } from 'react'
import type { Round } from '../../lib/api.types'
import { moveText } from '@/components/live/math'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { KeyValuePanel } from '@/components/ui/KeyValuePanel'
import { Badge, type Tone } from '@/components/ui/Badge'
import { EVIDENCE_LABEL, moveEvidence, swapEvidence, type Evidence } from './evidence'
import { refundLink, swapLink } from './txlink'
import { headline, myPick, refundView, waitingText } from './verdict'

type Props = {
  round: Round
  accountId: string | null
  nowMs: number | null
}

const EXTERNAL = 'inline-flex min-h-11 items-center text-ghost underline transition-colors hover:text-paper md:min-h-0'

const EVIDENCE_TONE: Record<Evidence, Tone> = {
  verified: 'success',
  'not-measured': 'neutral',
  'swap-skipped': 'warn',
}

async function shareRace(setNote: (note: string) => void) {
  const url = window.location.href
  try {
    if (navigator.share) {
      await navigator.share({ url, title: 'Ghost Race' })
      return
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return
  }
  await navigator.clipboard.writeText(url)
  setNote('Link copied.')
}

export function RevealCard({ round, accountId, nowMs }: Props) {
  const [note, setNote] = useState<string | null>(null)
  const pick = myPick(round, accountId)
  const text = headline(round, pick)
  const refund = refundView(round, pick)
  const refundHref = refund.state === 'refunded' ? refundLink(refund.tx) : null
  const labels = [moveEvidence(round), swapEvidence(round)].filter((e): e is Evidence => e !== null)

  return (
    <article className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <Card variant="panel" className="flex flex-col gap-6 lg:col-span-7">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {labels.map((label) => (
              <Badge key={label} tone={EVIDENCE_TONE[label]} dot>
                {EVIDENCE_LABEL[label]}
              </Badge>
            ))}
          </div>
          <p className="text-display-md text-paper">{text ?? waitingText(round, nowMs)}</p>
          {round.result && round.result.status === 'ok' && (
            <p className="font-mono text-sm text-soft">Move {moveText(round.result.moveBps)}</p>
          )}
        </div>

        {round.reveal && (
          <KeyValuePanel
            title="Ghost plan and salt"
            rows={[
              { label: 'Direction', value: round.reveal.plan.dir },
              { label: 'P(up)', value: String(round.reveal.plan.pUp) },
              { label: 'Size USD', value: String(round.reveal.plan.sizeUsd) },
              { label: 'Max slippage', value: `${round.reveal.plan.maxSlipBps} bps` },
              { label: 'Salt', value: round.reveal.salt },
            ]}
          />
        )}
      </Card>

      <aside className="flex flex-col gap-6 lg:col-span-5">
        {refund.state === 'settling' && (
          <Card variant="flat" className="flex items-center gap-3 text-sm text-muted">
            <span aria-hidden className="inline-block size-3 animate-spin rounded-full border-2 border-line border-t-player motion-reduce:animate-none" />
            Refund: settling
          </Card>
        )}
        {refund.state === 'refunded' && (
          <Card variant="flat" className="flex flex-col gap-2 text-sm">
            <p className="text-paper">Refunded</p>
            {refundHref && (
              <a className={EXTERNAL} href={refundHref} target="_blank" rel="noopener noreferrer">
                View on HashScan
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            )}
          </Card>
        )}

        {round.reveal && <SwapLine swap={round.swap} />}

        <div className="flex flex-col gap-3">
          <Button href={`/verify/${round.id}`} size="lg" className="w-full">
            Verify
          </Button>
          <Button href={`/replay/${round.id}`} variant="secondary" size="lg" className="w-full">
            Replay the round
          </Button>
          <Button variant="secondary" size="lg" className="w-full" onClick={() => shareRace(setNote)}>
            Share race
          </Button>
          {note && (
            <p role="status" className="text-center text-xs text-muted">
              {note}
            </p>
          )}
        </div>
      </aside>
    </article>
  )
}

function SwapLine({ swap }: { swap: Round['swap'] }) {
  const href = swap?.tx ? swapLink(swap.tx) : null
  if (swap?.tx) {
    return (
      <Card variant="flat" className="text-sm">
        Swap
        {href && (
          <>
            {' · '}
            <a className={EXTERNAL} href={href} target="_blank" rel="noopener noreferrer">
              View on Sepolia
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </>
        )}
      </Card>
    )
  }
  return (
    <Card variant="flat" className="text-sm text-muted">
      {swap?.error ? `Execution skipped: ${swap.error}` : 'Execution skipped'}
    </Card>
  )
}
