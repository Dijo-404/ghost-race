import type { LandingData } from '../../lib/landing'
import { EYEBROW, H2, MONO, MUTED, SECTION } from './style'

export function BuiltOn({ data }: { data: LandingData | null }) {
  const ensName = data?.ghost?.name ?? 'moth.ghost-run.eth'
  const items = [
    {
      name: 'Hedera Consensus Service (HCS)',
      line: 'Commits, reveals and results are messages on public topics, so their order and timing can be read by anyone.',
    },
    {
      name: 'x402',
      line: 'The 0.5 HBAR entry is an HTTP 402 payment: the server asks, your wallet pays, and the server settles it on Hedera testnet.',
    },
    {
      name: 'Uniswap quotes',
      line: 'Each round is scored on two price quotes from Uniswap. Swap profit never decides a result.',
    },
    {
      name: 'ENS',
      line: `The ghost goes by a readable ENS name, ${ensName}, so its account can be looked up by name.`,
    },
  ]
  return (
    <section id="built" aria-labelledby="built-title" className={SECTION}>
      <div className="grid gap-10 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <p className={EYEBROW}>Built on</p>
          <h2 id="built-title" className={`mt-4 ${H2}`}>
            Public services. <span className="text-[#f7f8f8]">Nothing custom in the middle.</span>
          </h2>
        </div>
        <ul className="lg:col-span-8">
          {items.map((item) => (
            <li key={item.name} className="grid gap-2 border-t border-[#23252a] py-6 last:border-b md:grid-cols-[14rem_1fr] md:gap-6">
              <p className={`text-[15px] font-semibold text-[#f7f8f8] ${MONO}`}>{item.name}</p>
              <p className={`text-[15px] leading-6 ${MUTED}`}>{item.line}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
