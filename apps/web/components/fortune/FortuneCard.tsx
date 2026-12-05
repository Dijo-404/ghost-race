import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { Fortune } from '../../lib/api.types'
import { Card } from '@/components/ui/Card'
import { PageHeader } from '@/components/ui/PageHeader'
import { Stat } from '@/components/ui/Stat'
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
const LINK =
  'inline-flex min-h-11 items-center rounded-sm text-primary-hover underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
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
    <section className="space-y-8">
      <style>{CRACK_KEYFRAMES}</style>
      <PageHeader eyebrow="Fortune" title="Fortune cookie" />
      <div className="grid gap-8 lg:grid-cols-12">
        <div
          data-stage={stage}
          className={`flex min-h-64 items-center justify-center rounded-2xl border border-edge bg-surface-1 p-8 text-center lg:col-span-7 lg:min-h-96 motion-safe:transition-transform motion-safe:duration-700 ${cracking ? 'motion-safe:scale-105' : ''} ${resolved ? 'motion-safe:animate-[ghost-crack_600ms_ease-out]' : ''}`}
        >
          <p className="max-w-md text-display-md text-paper">{resolved && !opened ? HEADLINE.cracking : HEADLINE[stage]}</p>
        </div>
        <div className="flex flex-col gap-6 lg:col-span-5">
          {stage === 'sealed' && (
            <Stat label="Time to deadline" value={nowMs === null ? '--:--' : clock(Date.parse(fortune.deadline) - nowMs)} />
          )}
          {shown && outcome && (
            <Card variant="panel" className="space-y-3 text-sm">
              <p className="text-lg text-paper">{shown.plan.text}</p>
              <p className="text-muted">
                {shown.plan.asset}/USD closed at {outcome.price}, quoted in USDC. The threshold was {shown.plan.threshold}.
              </p>
            </Card>
          )}
          <ul className="flex flex-col gap-3 text-sm">
            {commitUrl && (
              <li>
                <a className={LINK} href={commitUrl} target="_blank" rel="noreferrer">
                  Commit on HCS
                </a>
              </li>
            )}
            <li>
              <Link className={LINK} href={`/verify/${fortune.id}`}>
                Verify this fortune
              </Link>
            </li>
          </ul>
        </div>
      </div>
    </section>
  )
}
