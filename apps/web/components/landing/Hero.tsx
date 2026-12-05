import Link from 'next/link'
import type { LandingData } from '../../lib/landing'
import { BUTTON_PRIMARY, BUTTON_SECONDARY, EYEBROW, MUTED } from './style'
import { Instrument } from './Instrument'

const SPECS = [
  { label: 'Network', value: 'Hedera testnet, with HCS for the record and x402 for entries' },
  { label: 'Seal', value: 'The ghost commits its move before the round opens' },
  { label: 'Verify', value: 'Six rules, re-run in your browser from the Mirror Node' },
]

export function Hero({ data, nowMs }: { data: LandingData | null; nowMs: number | null }) {
  const latest = data?.proof[0]?.id
  return (
    <section aria-labelledby="hero-title" className="mx-auto w-full max-w-[1280px] px-5 pt-14 md:px-8 md:pt-20">
      <div className="grid gap-12 lg:grid-cols-12 lg:gap-10">
        <div className="lg:col-span-7">
          <p className={EYEBROW}>ETHGlobal Agentic Markets, testnet</p>
          <h1
            id="hero-title"
            className="mt-5 text-[36px] font-[510] leading-[1.05] tracking-[-0.9px] text-[#f7f8f8] md:text-[56px] md:tracking-[-1.2px] lg:text-[64px] lg:leading-none lg:tracking-[-1.4px]"
          >
            Race an AI trader whose move is sealed before the round opens.
          </h1>
          <p className={`mt-6 max-w-xl text-[17px] leading-7 md:text-[18px] ${MUTED}`}>
            Ghost Race is a testnet game where an AI trader commits its move as a hash on Hedera before each round
            opens, so every result can be re-checked.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/app" className={BUTTON_PRIMARY}>
              Launch app
            </Link>
            <Link href={latest ? `/verify/${latest}` : '#proof'} className={BUTTON_SECONDARY}>
              Verify a round
            </Link>
          </div>
        </div>
        <div className="lg:col-span-5">
          <Instrument data={data} nowMs={nowMs} />
        </div>
      </div>
      <dl className="mt-14 grid gap-px overflow-hidden rounded-xl border border-white/8 bg-[#23252a] md:grid-cols-3">
        {SPECS.map((spec) => (
          <div key={spec.label} className="bg-[#08090a] p-5">
            <dt className={EYEBROW}>{spec.label}</dt>
            <dd className="mt-2 text-sm leading-6 text-[#d0d6e0]">{spec.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
