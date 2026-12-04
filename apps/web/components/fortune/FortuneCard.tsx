import Link from 'next/link'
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

function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function safeUrl(url: string): string | null {
  return /^https:\/\//.test(url) ? url : null
}

export function FortuneCard({ fortune, stage, nowMs }: Props) {
  const { reveal, outcome } = fortune
  const shown = stage === 'called_it' || stage === 'wrong' ? reveal : null
  const commitUrl = safeUrl(fortune.commit.url)
  const cracking = stage === 'cracking' || stage === 'called_it' || stage === 'wrong'

  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Fortune cookie</h1>
      <div
        data-stage={stage}
        className={`flex h-40 items-center justify-center rounded-lg border border-line bg-panel text-center motion-safe:transition-transform motion-safe:duration-700 ${cracking ? 'motion-safe:scale-105' : ''}`}
      >
        <p className="px-6 text-lg">{HEADLINE[stage]}</p>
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
