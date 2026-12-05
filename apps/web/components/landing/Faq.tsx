import { EYEBROW, H2, LINK, MUTED, SECTION } from './style'
import Link from 'next/link'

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
    <section id="faq" aria-labelledby="faq-title" className={SECTION}>
      <div className="grid gap-10 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <p className={EYEBROW}>Questions</p>
          <h2 id="faq-title" className={`mt-4 ${H2}`}>
            Straight answers. <span className="text-[#f7f8f8]">Testnet only.</span>
          </h2>
          <p className={`mt-6 text-[15px] leading-6 ${MUTED}`}>
            Setup steps are on the <Link href="/onboarding" className={LINK}>first-time setup</Link> page.
          </p>
        </div>
        <div className="lg:col-span-8">
          {QUESTIONS.map((item) => (
            <details key={item.q} className="group border-t border-[#23252a] py-5 last:border-b">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-medium text-[#f7f8f8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5e6ad2]">
                {item.q}
                <span aria-hidden="true" className={`text-xl leading-none ${MUTED} group-open:hidden`}>+</span>
                <span aria-hidden="true" className={`hidden text-xl leading-none ${MUTED} group-open:inline`}>-</span>
              </summary>
              <p className={`mt-2 max-w-2xl text-[15px] leading-6 ${MUTED}`}>{item.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
