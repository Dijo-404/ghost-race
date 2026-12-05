'use client'

import { Button } from '@/components/ui/Button'
import { ErrorPanel } from '@/components/shell/ErrorPanel'

export default function AppError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <ErrorPanel {...props}>
      <Button href="/app" variant="secondary" size="md">
        Back to overview
      </Button>
    </ErrorPanel>
  )
}
