import type { Fortune } from '../../lib/api.types'
import { CopyLink } from './CopyLink'
import { safeUrl, scored } from './copy'

type Props = {
  fortune: Fortune
}

export function RevealedCard({ fortune }: Props) {
  const { state, reveal, outcome } = fortune
  const revealUrl = reveal ? safeUrl(reveal.ref.url) : null

  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Fortune</h1>
      {outcome && scored(fortune) ? (
        <p className={`text-3xl font-semibold ${outcome.hit ? 'text-win' : 'text-fail'}`}>
          {outcome.hit ? 'Called it' : 'Wrong'}
        </p>
      ) : state === 'void' ? (
        <p className="text-lg">No reveal in time. The ghost loses this one.</p>
      ) : (
        <p className="text-lg">Revealed, no result yet.</p>
      )}
      {reveal && (
        <div className="space-y-2 text-sm">
          <p className="text-lg">{reveal.plan.text}</p>
          {outcome && scored(fortune) && outcome.price && (
            <p className="text-muted">
              Close {outcome.price} against a threshold of {reveal.plan.threshold}.
            </p>
          )}
        </div>
      )}
      {revealUrl && (
        <a className="block text-sm underline" href={revealUrl} target="_blank" rel="noreferrer">
          Reveal on HCS
        </a>
      )}
      <CopyLink />
    </section>
  )
}
