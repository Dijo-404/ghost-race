import Link from 'next/link'
import { Split } from './Split'

const QUESTIONS = [
  {
    q: 'Is this real money?',
    a: 'No. Ghost Race runs on the Hedera testnet. Entries are paid in test HBAR that has no value.',
  },
  {
    q: 'Why does a round sometimes end FLAT?',
    a: 'A move within 3 basis points of the open counts as FLAT. Neither UP nor DOWN is correct for a move that small, so only a FLAT call wins it.',
  },
  {
    q: 'What if the ghost cheats?',
    a: 'It cannot change its move after the seal. The hash is public before the round opens, and the verify rules check the reveal against it. A missing or mismatched reveal voids the round as a ghost loss.',
  },
  {
    q: 'How do I get HBAR?',
    a: 'Create a testnet account in your own wallet, then get test HBAR from the Hedera faucet. The setup page links to the faucet.',
  },
]

export function Faq() {
  return (
    <Split
      id="faq"
      eyebrow="Questions"
      title={
        <>
          Straight answers. <span className="text-paper">Testnet only.</span>
        </>
      }
      description={
        <>
          Setup steps are on the{' '}
          <Link href="/onboarding" className="inline-flex min-h-11 items-center text-primary-hover underline-offset-4 hover:underline md:min-h-0">
            first-time setup
          </Link>{' '}
          page.
        </>
      }
    >
      {QUESTIONS.map((item) => (
        <details key={item.q} className="group border-t border-line py-5 last:border-b">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-medium text-paper">
            {item.q}
            <span aria-hidden="true" className="text-xl leading-none text-muted group-open:hidden">
              +
            </span>
            <span aria-hidden="true" className="hidden text-xl leading-none text-muted group-open:inline">
              -
            </span>
          </summary>
          <p className="mt-2 max-w-2xl text-[15px] leading-6 text-muted">{item.a}</p>
        </details>
      ))}
    </Split>
  )
}
