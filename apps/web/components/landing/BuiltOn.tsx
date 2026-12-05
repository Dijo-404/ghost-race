import type { LandingData } from '../../lib/landing'
import { Split } from './Split'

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
    <Split
      id="built"
      eyebrow="Built on"
      title={
        <>
          Public services. <span className="text-paper">Nothing custom in the middle.</span>
        </>
      }
    >
      <ul>
        {items.map((item) => (
          <li key={item.name} className="grid gap-2 border-t border-line py-6 last:border-b md:grid-cols-[14rem_1fr] md:gap-6">
            <p className="font-mono text-[15px] font-semibold text-paper">{item.name}</p>
            <p className="text-[15px] leading-6 text-muted">{item.line}</p>
          </li>
        ))}
      </ul>
    </Split>
  )
}
