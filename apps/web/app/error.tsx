'use client'

import { Button } from '@/components/ui/Button'
import { Container } from '@/components/ui/Container'
import { ErrorPanel } from '@/components/shell/ErrorPanel'
import { Wordmark } from '@/components/shell/Wordmark'

export default function Error(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="flex min-h-dvh flex-col bg-ink">
      <header className="border-b border-edge">
        <Container className="flex h-16 items-center">
          <Wordmark />
        </Container>
      </header>
      <main id="main" tabIndex={-1} className="flex flex-1 items-center">
        <Container>
          <ErrorPanel {...props}>
            <Button href="/" variant="secondary" size="md">
              Back to home
            </Button>
          </ErrorPanel>
        </Container>
      </main>
    </div>
  )
}
