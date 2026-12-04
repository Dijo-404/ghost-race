import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import { Nav } from '@/components/Nav'
import './globals.css'

export const metadata: Metadata = {
  title: 'Ghost Race',
  description: 'Race an AI ghost whose move was sealed on Hedera before the round opened.',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0c0d10',
}

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-dvh antialiased">
        <header className="mx-auto flex w-full max-w-md items-center px-5 pt-5">
          <span className="text-sm font-semibold tracking-tight">
            ghost<span className="text-ghost">/</span>race
          </span>
        </header>
        <main className="mx-auto w-full max-w-md px-5 pt-6 pb-28">{children}</main>
        <Nav />
      </body>
    </html>
  )
}
