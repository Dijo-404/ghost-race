export type AppLink = { href: string; label: string; short: string }

// Shared by the sidebar and the phone tab bar. Labels fit the 8-tab bar at 390 px.
export const APP_LINKS: AppLink[] = [
  { href: '/app', label: 'Overview', short: 'Home' },
  { href: '/live', label: 'Live', short: 'Live' },
  { href: '/fortune', label: 'Fortune', short: 'Fortune' },
  { href: '/picks', label: 'My picks', short: 'Picks' },
  { href: '/ghost', label: 'Ghost', short: 'Ghost' },
  { href: '/ledger', label: 'Ledger', short: 'Ledger' },
  { href: '/verify', label: 'Verify', short: 'Verify' },
  { href: '/onboarding', label: 'Setup', short: 'Setup' },
]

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
