import Link from 'next/link'
import { Suspense, type ReactNode } from 'react'
import { ensApp, hashscanTopic } from '@/lib/links'
import { env } from '@/lib/env'
import { getRecentRounds } from '@/lib/rounds'
import { hashscanAccount, siteIds, siteLinks } from '@/lib/site'
import { Container } from '@/components/ui/Container'
import { NewTab } from '@/components/ui/NewTab'

type Item = { label: string; href: string; external?: boolean }

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-sm text-soft hover:text-paper md:min-h-0">
      {children}
      <NewTab />
    </a>
  )
}

function Column({ title, items }: { title: string; items: Item[] }) {
  return (
    <nav aria-label={title}>
      <p className="eyebrow">{title}</p>
      <ul className="mt-4 flex flex-col gap-3 text-sm">
        {items.map((item) => (
          <li key={item.label}>
            {item.external ? (
              <ExternalLink href={item.href}>{item.label}</ExternalLink>
            ) : (
              <Link href={item.href} className="inline-flex min-h-11 items-center rounded-sm text-soft hover:text-paper md:min-h-0">
                {item.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </nav>
  )
}

function IdLine({ label, id, href }: { label: string; id: string; href: string | null }) {
  if (!id || !href) {
    return (
      <li className="flex flex-col">
        <span className="text-soft">{label}</span>
        <span className="font-mono text-xs text-faint">Not set</span>
      </li>
    )
  }
  return (
    <li className="flex flex-col">
      <ExternalLink href={href}>{label}</ExternalLink>
      <span className="break-all font-mono text-xs text-faint">{id}</span>
    </li>
  )
}

export async function latestReplayHref(): Promise<string> {
  try {
    const [latest] = await getRecentRounds(1)
    return latest ? `/replay/${latest.id}` : '/verify'
  } catch {
    return '/verify'
  }
}

const proofItems = (replayHref: string): Item[] => [
  { label: 'Ghost', href: '/ghost' },
  { label: 'Ledger', href: '/ledger' },
  { label: 'Verify', href: '/verify' },
  { label: 'Replay a round', href: replayHref },
]

async function ProofColumn() {
  return <Column title="Proof" items={proofItems(await latestReplayHref())} />
}

export function SiteFooter() {
  const ids = siteIds()
  const ens = env.ensName
  return (
    <footer className="mt-auto border-t border-edge bg-ink">
      <Container className="grid gap-10 py-14 sm:grid-cols-2 lg:grid-cols-5">
        <Column
          title="Product"
          items={[
            { label: 'Launch app', href: '/app' },
            { label: 'How it works', href: '/#how' },
            { label: 'Fortune', href: '/fortune' },
            { label: 'My picks', href: '/picks' },
          ]}
        />
        <Suspense fallback={<Column title="Proof" items={proofItems('/verify')} />}>
          <ProofColumn />
        </Suspense>
        <Column
          title="Build"
          items={[
            { label: 'GitHub', href: siteLinks.repo, external: true },
            { label: 'Docs', href: siteLinks.docs, external: true },
            { label: 'Architecture', href: siteLinks.architecture, external: true },
            { label: 'Contracts', href: siteLinks.contracts, external: true },
          ]}
        />
        <nav aria-label="Network">
          <p className="eyebrow">Network</p>
          <ul className="mt-4 flex flex-col gap-3 text-sm">
            <IdLine label="Commits topic" id={ids.commits} href={ids.commits ? hashscanTopic(ids.commits) : null} />
            <IdLine label="Rounds topic" id={ids.rounds} href={ids.rounds ? hashscanTopic(ids.rounds) : null} />
            <IdLine label="Ledger topic" id={ids.ledger} href={ids.ledger ? hashscanTopic(ids.ledger) : null} />
            <IdLine label="Ghost account" id={ids.ghostAccount} href={ids.ghostAccount ? hashscanAccount(ids.ghostAccount) : null} />
            <li className="flex flex-col">
              {ens ? <ExternalLink href={ensApp(ens)}>{ens}</ExternalLink> : <span className="text-soft">ENS name</span>}
              {ens ? null : <span className="font-mono text-xs text-faint">Not set</span>}
            </li>
          </ul>
        </nav>
        <nav aria-label="Notice">
          <p className="eyebrow">Notice</p>
          <ul className="mt-4 flex flex-col gap-3 text-sm leading-6 text-muted">
            <li>Testnet only. No real money changes hands.</li>
            <li>MIT license.</li>
            <li>No accounts or cookies beyond the wallet session.</li>
          </ul>
        </nav>
      </Container>
    </footer>
  )
}
