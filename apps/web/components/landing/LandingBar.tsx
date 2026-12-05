import Link from 'next/link'
import { BUTTON_PRIMARY, FOCUS } from './style'

const LINKS = [
  { href: '#how', label: 'How it works' },
  { href: '/ghost', label: 'Ghost' },
  { href: '/ledger', label: 'Ledger' },
  { href: '/live', label: 'Live' },
]

export function LandingBar() {
  return (
    <header className="sticky top-0 z-10 border-b border-[#23252a] bg-[#08090a]">
      <div className="mx-auto flex h-16 w-full max-w-[1280px] items-center gap-6 px-5 md:px-8">
        <Link href="/" className={`flex items-center gap-2 rounded-sm text-[15px] font-semibold text-[#f7f8f8] ${FOCUS}`}>
          <span aria-hidden="true" className="size-3 rounded-[3px] bg-[#5e6ad2]" />
          Ghost Race
        </Link>
        <nav aria-label="Site" className="hidden md:block">
          <ul className="flex items-center gap-6 text-sm text-[#d0d6e0]">
            {LINKS.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className={`rounded-sm hover:text-[#f7f8f8] ${FOCUS}`}>
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto flex items-center gap-2 md:gap-4">
          <Link href="/connect" className={`inline-flex min-h-11 items-center rounded-sm px-2 text-sm text-[#d0d6e0] hover:text-[#f7f8f8] ${FOCUS}`}>
            Sign in
          </Link>
          <span aria-hidden="true" className="hidden h-5 w-px bg-[#34363c] md:block" />
          <Link href="/app" className={BUTTON_PRIMARY}>
            Launch app
          </Link>
        </div>
      </div>
    </header>
  )
}
