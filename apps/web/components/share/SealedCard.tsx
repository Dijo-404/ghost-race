import type { HcsRef } from '../../lib/api.types'
import { Card } from '@/components/ui/Card'
import { NewTab } from '@/components/ui/NewTab'
import { CopyLink } from './CopyLink'
import { Countdown } from './Countdown'
import { safeUrl } from './copy'

type Props = {
  deadline: string
  commit: HcsRef
}

export function SealedCard({ deadline, commit }: Props) {
  const commitUrl = safeUrl(commit.url)

  return (
    <section className="flex flex-1 items-center justify-center px-6 py-16 md:px-8 md:py-24">
      <Card variant="panel" className="flex w-full max-w-2xl flex-col gap-8 p-8 md:p-12">
        <p className="eyebrow">Ghost&apos;s Fortune</p>
        <h1 className="text-display-lg text-paper">Sealed. The claim stays hidden until the deadline.</h1>
        <dl className="flex flex-col gap-2">
          <dt className="eyebrow">Time to deadline</dt>
          <dd className="tnum text-display-md text-paper">
            <Countdown deadline={deadline} />
          </dd>
        </dl>
        {commitUrl && (
          <a className="inline-flex min-h-11 items-center text-sm text-ghost underline transition-colors hover:text-paper md:min-h-0" href={commitUrl} target="_blank" rel="noopener noreferrer">
            Commit on HCS
            <NewTab />
          </a>
        )}
        <CopyLink />
      </Card>
    </section>
  )
}
