import type { HcsRef } from '../../lib/api.types'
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
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Fortune</h1>
      <p className="text-lg">Sealed. The claim stays hidden until the deadline.</p>
      <dl className="text-sm">
        <dt className="text-muted">Time to deadline</dt>
        <dd className="text-2xl tabular-nums">
          <Countdown deadline={deadline} />
        </dd>
      </dl>
      <ul className="space-y-3 text-sm">
        {commitUrl && (
          <li>
            <a className="underline" href={commitUrl} target="_blank" rel="noreferrer">
              Commit on HCS
            </a>
          </li>
        )}
      </ul>
      <CopyLink />
    </section>
  )
}
