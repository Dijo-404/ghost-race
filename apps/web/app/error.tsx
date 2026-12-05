'use client'

import { Button } from '@/components/ui/Button'
import { Container } from '@/components/ui/Container'
import { Wordmark } from '@/components/shell/Wordmark'

export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="flex min-h-dvh flex-col bg-ink">
      <header className="border-b border-edge">
        <Container className="flex h-16 items-center">
          <Wordmark />
        </Container>
      </header>
      <main id="main" className="flex flex-1 items-center">
        <Container className="flex flex-col items-start gap-6 py-16">
          <h1 className="text-display-md text-paper">Something went wrong.</h1>
          <p className="max-w-prose text-[15px] leading-6 text-soft">
            The page could not load. Try again, or go back to the landing page.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => reset()} variant="primary" size="md">
              Try again
            </Button>
            <Button href="/" variant="secondary" size="md">
              Back to home
            </Button>
          </div>
        </Container>
      </main>
    </div>
  )
}
