'use client'

import { useEffect, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/Button'

export function ErrorPanel({ error, reset, children }: { error: Error & { digest?: string }; reset: () => void; children?: ReactNode }) {
  const router = useRouter()
  const [, startTransition] = useTransition()

  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <div className="flex flex-col items-start gap-6 py-16">
      <h1 className="text-display-md text-paper">Something went wrong.</h1>
      <p className="max-w-prose text-[15px] leading-6 text-soft">
        The page could not load. Try again, or go back to the landing page.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button onClick={() => startTransition(() => { router.refresh(); reset() })} variant="primary" size="md">
          Try again
        </Button>
        {children}
      </div>
    </div>
  )
}
