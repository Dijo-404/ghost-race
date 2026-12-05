import type { LandingData } from '../../lib/landing'
import { BuiltOn } from './BuiltOn'
import { Cta } from './Cta'
import { Faq } from './Faq'
import { GhostRecord } from './GhostRecord'
import { Hero } from './Hero'
import { HowItWorks } from './HowItWorks'
import { LedgerSummary } from './LedgerSummary'
import { LiveProof } from './LiveProof'
import { Rules } from './Rules'

export function LandingView({ data, nowMs }: { data: LandingData | null; nowMs: number | null }) {
  return (
    <>
      <Hero data={data} nowMs={nowMs} />
      <HowItWorks />
      <LiveProof data={data} />
      <Rules />
      <GhostRecord data={data} />
      <LedgerSummary data={data} />
      <BuiltOn data={data} />
      <Faq />
      <Cta />
    </>
  )
}
