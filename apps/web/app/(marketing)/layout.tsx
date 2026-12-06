import type { ReactNode } from 'react'
import { SiteFooter } from '@/components/shell/SiteFooter'
import { SiteNav } from '@/components/shell/SiteNav'

export default function MarketingLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="flex min-h-dvh flex-col bg-ink">
      <SiteNav />
      <main id="main" tabIndex={-1} className="flex flex-1 scroll-mt-16 flex-col">
        {children}
      </main>
      <SiteFooter />
    </div>
  )
}
