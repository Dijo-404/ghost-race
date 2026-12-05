import Link from 'next/link'
import type { LandingData } from '../../lib/landing'
import { FOCUS, LINK, MONO, MUTED } from './style'

const COLUMNS = [
  {
    title: 'Product',
    links: [
      { href: '/app', label: 'Launch app' },
      { href: '/live', label: 'Live race' },
      { href: '/fortune', label: "Ghost's Fortune" },
    ],
  },
  {
    title: 'Ghost',
    links: [
      { href: '/ghost', label: 'Record and calibration' },
      { href: '/ledger', label: 'Ledger' },
    ],
  },
  {
    title: 'Account',
    links: [
      { href: '/connect', label: 'Sign in' },
      { href: '/onboarding', label: 'First-time setup' },
    ],
  },
]

export function Footer({ data }: { data: LandingData | null }) {
  const topics = data?.ghost?.topics
  const latest = data?.proof[0]?.id
  return (
    <footer className="border-t border-[#23252a]">
      <div className="mx-auto grid w-full max-w-[1280px] gap-10 px-5 py-14 md:grid-cols-[2fr_1fr_1fr_1fr] md:px-8">
        <div className="space-y-4">
          <p className="text-[15px] font-semibold text-[#f7f8f8]">Ghost Race</p>
          <p className={`max-w-sm text-sm ${MUTED}`}>
            Testnet only. No real funds move on this site. Every round can be checked against the public ledger.
          </p>
          <dl className={`grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12px] ${MONO}`}>
            <dt className={MUTED}>Ghost account</dt>
            <dd className="break-all">{data?.ghost?.ghostAccount ?? 'No data yet'}</dd>
            <dt className={MUTED}>Commits topic</dt>
            <dd className="break-all">{topics?.commits ?? 'No data yet'}</dd>
            <dt className={MUTED}>Rounds topic</dt>
            <dd className="break-all">{topics?.rounds ?? 'No data yet'}</dd>
            <dt className={MUTED}>Ledger topic</dt>
            <dd className="break-all">{topics?.ledger ?? 'No data yet'}</dd>
          </dl>
        </div>
        {COLUMNS.map((column) => (
          <nav key={column.title} aria-label={column.title}>
            <p className="text-[12px] font-medium uppercase tracking-[0.4px] text-[#8a8f98]">{column.title}</p>
            <ul className="mt-4 space-y-3 text-sm text-[#d0d6e0]">
              {column.links.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className={`inline-flex min-h-11 items-center rounded-sm hover:text-[#f7f8f8] ${FOCUS}`}>
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className={`border-t border-[#23252a] px-5 py-6 text-[12px] md:px-8 ${MUTED}`}>
        <div className="mx-auto flex w-full max-w-[1280px] flex-wrap gap-x-6 gap-y-2">
          <span>Hedera testnet</span>
          {latest ? (
            <Link href={`/verify/${latest}`} className={LINK}>
              Verify the latest round
            </Link>
          ) : null}
        </div>
      </div>
    </footer>
  )
}
