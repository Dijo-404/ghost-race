export type AppLink = { href: string; label: string }

// The sidebar lists all eight; the phone tab bar shows the first four and puts the rest under More.
export const APP_LINKS: AppLink[] = [
  { href: '/app', label: 'Overview' },
  { href: '/live', label: 'Live' },
  { href: '/fortune', label: 'Fortune' },
  { href: '/picks', label: 'My picks' },
  { href: '/ghost', label: 'Ghost' },
  { href: '/ledger', label: 'Ledger' },
  { href: '/verify', label: 'Verify' },
  { href: '/onboarding', label: 'Setup' },
]

export const TAB_LINKS = APP_LINKS.slice(0, 4)
export const MORE_LINKS = APP_LINKS.slice(4)

export function isActive(pathname: string, href: string): boolean {
  if (href === '/app') return pathname === '/app'
  return pathname === href || pathname.startsWith(`${href}/`)
}

export const MARKETING_LINKS = [
  { href: '/#how', label: 'How it works' },
  { href: '/ghost', label: 'Ghost' },
  { href: '/ledger', label: 'Ledger' },
  { href: '/verify', label: 'Verify' },
] as const
