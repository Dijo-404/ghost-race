'use client'

import './globals.css'
import Link from 'next/link'
import { useEffect } from 'react'

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <html lang="en">
      <body className="min-h-dvh bg-ink font-sans text-paper antialiased">
        <main id="main" className="mx-auto flex min-h-dvh max-w-3xl flex-col items-start justify-center gap-6 px-6">
          <h1 className="text-display-md text-paper">Something went wrong.</h1>
          <p className="max-w-prose text-[15px] leading-6 text-soft">The app could not load. Try again, or reload the page.</p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => reset()}
              className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg bg-primary px-4 text-sm font-medium text-paper hover:bg-primary-hover active:bg-primary-press"
            >
              Try again
            </button>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg border border-edge-strong bg-surface-2 px-4 text-sm font-medium text-paper hover:bg-surface-3"
            >
              Back to home
            </Link>
          </div>
        </main>
      </body>
    </html>
  )
}
