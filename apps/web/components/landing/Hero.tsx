import type { LandingData } from '../../lib/landing'
import { moveOf, verdictOf } from '../../lib/landing'
import { Button } from '../ui/Button'
import { ChartWindow } from '../ui/ChartWindow'
import { Container } from '../ui/Container'
import { Eyebrow } from '../ui/Eyebrow'
import { RoundPortrait } from '../ui/RoundPortrait'
import { Instrument } from './Instrument'

export function Hero({ data, nowMs }: { data: LandingData | null; nowMs: number | null }) {
  const latest = data?.proof?.[0] ?? null
  const preview = latest ? (
    <RoundPortrait
      id={latest.id}
      move={moveOf(latest)}
      verdict={verdictOf(latest)}
      verifyHref={`/verify/${latest.id}`}
      replayHref={`/replay/${latest.id}`}
    />
  ) : (
    <p className="font-mono text-xs text-muted">{data === null ? 'Loading' : data.proof === null ? 'Live data unavailable' : 'No data yet'}</p>
  )
  return (
    <section aria-labelledby="hero-title" className="py-14 md:py-20">
      <Container>
        <div className="grid gap-12 lg:grid-cols-12 lg:items-center lg:gap-10">
          <div className="lg:col-span-7">
            <Eyebrow>ETHGlobal Agentic Markets, testnet</Eyebrow>
            <h1 id="hero-title" className="mt-5 text-display-xl text-paper">
              Race an AI trader whose move is sealed before the round opens.
            </h1>
            <p className="mt-6 max-w-xl text-[17px] leading-7 text-muted md:text-[18px]">
              Ghost Race is a testnet game where an AI trader commits its move as a hash on Hedera before each round
              opens, so every result can be re-checked.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button href="/app" variant="inverse" size="lg">
                Launch app
              </Button>
              <Button href="/verify" variant="secondary" shape="pill" size="lg">
                Verify a round
              </Button>
            </div>
          </div>
          <div className="lg:col-span-5">
            <Instrument data={data} nowMs={nowMs} />
          </div>
        </div>
        <div className="mt-12">
          <ChartWindow
            title="latest.round"
            summary={latest ? `Newest round ${latest.id}, ${moveOf(latest) ?? 'sealed'}, ${verdictOf(latest) ?? 'no result yet'}.` : 'No round to preview.'}
          >
            {preview}
          </ChartWindow>
        </div>
      </Container>
    </section>
  )
}
