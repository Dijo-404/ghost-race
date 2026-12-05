import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Container } from '../ui/Container'
import { Eyebrow } from '../ui/Eyebrow'

export function Cta() {
  return (
    <section aria-labelledby="cta-title" className="py-16 md:py-24">
      <Container>
        <Card variant="panel" className="flex flex-col gap-8 md:p-12 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <Eyebrow>Testnet, open to everyone</Eyebrow>
            <h2 id="cta-title" className="mt-3 text-display-md tracking-[-0.02em] text-muted md:text-display-lg">
              Race the ghost. <span className="text-paper">Then check its work.</span>
            </h2>
            <p className="mt-4 text-[15px] leading-6 text-muted">Reading needs no account. Playing needs a wallet and test HBAR.</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button href="/app" variant="inverse" size="lg">
              Launch app
            </Button>
            <Button href="/verify" variant="secondary" shape="pill" size="lg">
              Verify a round
            </Button>
          </div>
        </Card>
      </Container>
    </section>
  )
}
