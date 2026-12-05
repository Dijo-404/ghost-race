import Link from 'next/link'
import { BUTTON_PRIMARY, BUTTON_SECONDARY, EYEBROW, H2, MUTED, SECTION } from './style'

export function Cta({ verifyHref }: { verifyHref: string }) {
  return (
    <section aria-labelledby="cta-title" className={SECTION}>
      <div className="flex flex-col gap-8 rounded-xl border border-white/8 bg-[#0f1011] p-8 md:flex-row md:items-center md:justify-between md:p-12">
        <div className="max-w-2xl">
          <p className={EYEBROW}>Testnet, open to everyone</p>
          <h2 id="cta-title" className={`mt-4 ${H2}`}>
            Race the ghost. <span className="text-[#f7f8f8]">Then check its work.</span>
          </h2>
          <p className={`mt-4 text-[15px] leading-6 ${MUTED}`}>Reading needs no account. Playing needs a wallet and test HBAR.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link href="/app" className={BUTTON_PRIMARY}>
            Launch app
          </Link>
          <Link href={verifyHref} className={BUTTON_SECONDARY}>
            Verify a round
          </Link>
        </div>
      </div>
    </section>
  )
}
