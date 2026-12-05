import Link from 'next/link'
import { Button } from '@/components/ui/Button'
import { Container } from '@/components/ui/Container'

export const metadata = { title: 'Sign in' }

export default function ConnectPage() {
  return (
    <Container className="flex flex-col gap-6 py-16 md:py-24">
      <h1 className="text-display-md text-paper">Sign in</h1>
      <p className="max-w-xl text-[15px] leading-6 text-muted">
        Wallet sign-in is being built. Until then you can look around without an account.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button href="/app" variant="secondary">
          Continue as spectator
        </Button>
        <Link href="/onboarding" className="inline-flex min-h-11 items-center text-sm text-primary-hover underline-offset-4 hover:underline md:min-h-10">
          New player setup
        </Link>
      </div>
    </Container>
  )
}
