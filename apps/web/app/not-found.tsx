import type { Metadata } from 'next'
import { Button } from '@/components/ui/Button'
import { Container } from '@/components/ui/Container'
import { Wordmark } from '@/components/shell/Wordmark'

export const metadata: Metadata = { title: 'Page not found' }

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-ink">
      <header className="border-b border-edge">
        <Container className="flex h-16 items-center">
          <Wordmark />
        </Container>
      </header>
      <main id="main" tabIndex={-1} className="flex flex-1 items-center">
        <Container className="flex flex-col items-start gap-6 py-16">
          <p className="font-mono text-[13px] text-muted">404</p>
          <h1 className="text-display-md text-paper">This page does not exist.</h1>
          <p className="max-w-prose text-[15px] leading-6 text-soft">
            The link may be old, or the round may have a different ID. Start from the landing page or launch the app.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button href="/" variant="secondary" size="md">
              Back to home
            </Button>
            <Button href="/app" variant="inverse" size="md">
              Launch app
            </Button>
          </div>
        </Container>
      </main>
    </div>
  )
}
