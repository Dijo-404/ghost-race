'use client'

import Link from 'next/link'
import { useState } from 'react'
import type { Round } from '../../lib/api.types'
import { refundLink, swapLink } from './txlink'
import { headline, myPick, refundView, waitingText } from './verdict'

type Props = {
  round: Round
  accountId: string | null
  nowMs: number | null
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

  return (
    <article className="flex flex-col gap-5 rounded-lg border border-line bg-panel p-5">
      <p className="text-xl font-semibold tracking-tight">{text ?? waitingText(round, nowMs)}</p>

      {refund.state === 'settling' && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <span aria-hidden className="inline-block size-3 animate-spin rounded-full border-2 border-line border-t-player" />
          Refund: settling
        </p>
      )}
      {refund.state === 'refunded' && (
        <p className="text-sm">
          Refunded
          {refundHref && (
            <>
              {' · '}
              <a className="text-ghost underline" href={refundHref} target="_blank" rel="noreferrer">
                View on HashScan
              </a>
            </>
          )}
        </p>
      )}

      {round.reveal && <SwapLine swap={round.swap} />}

      <div className="flex gap-3">
        <Link
          href={`/verify/${round.id}`}
          className="flex-1 rounded-lg border border-line py-3 text-center text-sm font-semibold"
        >
          Verify
        </Link>
        <button
          type="button"
          onClick={() => shareRace(setNote)}
          className="flex-1 rounded-lg border border-line py-3 text-sm font-semibold"
        >
          Share race
        </button>
      </div>
      {note && <p className="text-center text-xs text-muted">{note}</p>}
    </article>
  )
}

function SwapLine({ swap }: { swap: Round['swap'] }) {
  const href = swap?.tx ? swapLink(swap.tx) : null
  if (swap?.tx) {
    return (
      <p className="text-sm">
        Swap
        {href && (
          <>
            {' · '}
            <a className="text-ghost underline" href={href} target="_blank" rel="noreferrer">
              View on Sepolia
            </a>
          </>
        )}
      </p>
    )
  }
  return (
    <p className="text-sm text-muted">
      {swap?.error ? `Execution skipped: ${swap.error}` : 'Execution skipped'}
    </p>
  )
}
