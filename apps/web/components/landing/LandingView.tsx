import type { LandingData } from '../../lib/landing'
import { BuiltOn } from './BuiltOn'
import { Cta } from './Cta'
import { Faq } from './Faq'
import { Footer } from './Footer'
import { GhostRecord } from './GhostRecord'
import { Hero } from './Hero'
import { HowItWorks } from './HowItWorks'
import { LandingBar } from './LandingBar'
import { LedgerSummary } from './LedgerSummary'
import { LiveProof } from './LiveProof'
import { Rules } from './Rules'

export function LandingView({ data, nowMs }: { data: LandingData | null; nowMs: number | null }) {
  const latest = data?.proof[0]?.id
  return (
    <div className="min-h-dvh bg-[#08090a] text-[#d0d6e0]">
      <LandingBar />
      <Hero data={data} nowMs={nowMs} />
      <HowItWorks />
      <LiveProof data={data} />
      <Rules />
      <GhostRecord data={data} />
      <LedgerSummary data={data} />
      <BuiltOn data={data} />
      <Faq />
      <Cta verifyHref={latest ? `/verify/${latest}` : '#proof'} />
      <Footer data={data} />
    </div>
  )
}
