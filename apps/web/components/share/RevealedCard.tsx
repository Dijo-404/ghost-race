import type { Fortune } from '../../lib/api.types'
import { Card } from '@/components/ui/Card'
import { NewTab } from '@/components/ui/NewTab'
import { CopyLink } from './CopyLink'
import { safeUrl, scored } from './copy'

type Props = {
  fortune: Fortune
}

export function RevealedCard({ fortune }: Props) {
  const { state, reveal, outcome } = fortune
  const revealUrl = reveal ? safeUrl(reveal.ref.url) : null

  return (
    <section className="flex flex-1 items-center justify-center px-6 py-16 md:px-8 md:py-24">
      <Card variant="panel" className="flex w-full max-w-2xl flex-col gap-8 p-8 md:p-12">
        <p className="eyebrow">Ghost&apos;s Fortune</p>
        {outcome && scored(fortune) ? (
          <h1 className={`text-display-lg ${outcome.hit ? 'text-win' : 'text-fail'}`}>{outcome.hit ? 'Called it' : 'Wrong'}</h1>
        ) : state === 'void' ? (
          <h1 className="text-display-md text-paper">No reveal in time. The ghost loses this one.</h1>
        ) : (
          <h1 className="text-display-md text-paper">Revealed, no result yet.</h1>
        )}
        {reveal && (
          <div className="flex flex-col gap-3">
            <p className="text-lg leading-7 text-soft">{reveal.plan.text}</p>
            {outcome && scored(fortune) && outcome.price && (
              <p className="font-mono text-sm text-muted">
                Close {outcome.price} against a threshold of {reveal.plan.threshold}.
              </p>
            )}
          </div>
        )}
        {revealUrl && (
          <a className="inline-flex min-h-11 items-center text-sm text-ghost underline transition-colors hover:text-paper md:min-h-0" href={revealUrl} target="_blank" rel="noopener noreferrer">
            Reveal on HCS
            <NewTab />
          </a>
        )}
        <CopyLink />
      </Card>
    </section>
  )
}
