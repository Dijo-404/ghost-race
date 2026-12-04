import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { Fortune } from '../../lib/api.types'
import type { CookieStage } from './stage'

type Props = {
  fortune: Fortune
  stage: CookieStage
  nowMs: number | null
}

const HEADLINE: Record<CookieStage, string> = {
  sealed: 'Sealed. The claim stays hidden until the deadline.',
  cracking: 'Cracking open',
  called_it: 'Called it',
  wrong: 'Wrong',
  void: 'No reveal in time. The ghost loses this one.',
}

const CRACK_MS = 600
const CRACK_KEYFRAMES =
  '@keyframes ghost-crack{0%{transform:scale(1)}40%{transform:scale(1.08) rotate(-2deg)}70%{transform:scale(1.03) rotate(1.5deg)}100%{transform:scale(1.05)}}'

function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

function safeUrl(url: string): string | null {
  return /^https:\/\//.test(url) ? url : null
}

export function FortuneCard({ fortune, stage, nowMs }: Props) {
  const { reveal, outcome } = fortune
  const shown = stage === 'called_it' || stage === 'wrong' ? reveal : null
  const commitUrl = safeUrl(fortune.commit.url)
  const cracking = stage === 'cracking' || stage === 'called_it' || stage === 'wrong'
  const resolved = stage === 'called_it' || stage === 'wrong'
  const [opened, setOpened] = useState(false)

  useEffect(() => {
    if (!resolved) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const timer = setTimeout(() => setOpened(true), reduced ? 0 : CRACK_MS)
    return () => clearTimeout(timer)
  }, [resolved])

  return (
    <section className="space-y-6">
      <style>{CRACK_KEYFRAMES}</style>
      <h1 className="text-2xl font-semibold tracking-tight">Fortune cookie</h1>
      <div
        data-stage={stage}
        className={`flex h-40 items-center justify-center rounded-lg border border-line bg-panel text-center motion-safe:transition-transform motion-safe:duration-700 ${cracking ? 'motion-safe:scale-105' : ''} ${resolved ? 'motion-safe:animate-[ghost-crack_600ms_ease-out]' : ''}`}
      >
        <p className="px-6 text-lg">{resolved && !opened ? HEADLINE.cracking : HEADLINE[stage]}</p>
      </div>
      {stage === 'sealed' && (
        <dl className="text-sm">
          <dt className="text-muted">Time to deadline</dt>
          <dd className="text-2xl tabular-nums">{nowMs === null ? '--:--' : clock(Date.parse(fortune.deadline) - nowMs)}</dd>
        </dl>
      )}
      {shown && outcome && (
        <div className="space-y-2 text-sm">
          <p className="text-lg">{shown.plan.text}</p>
          <p className="text-muted">
            Close {outcome.price} against a threshold of {shown.plan.threshold}.
          </p>
        </div>
      )}
      <ul className="space-y-2 text-sm">
        {commitUrl && (
          <li>
            <a className="underline" href={commitUrl} target="_blank" rel="noreferrer">
              Commit on HCS
            </a>
          </li>
        )}
        <li>
          <Link className="underline" href={`/verify/${fortune.id}`}>
            Verify this fortune
          </Link>
        </li>
      </ul>
    </section>
  )
}
