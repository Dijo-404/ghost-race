'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Container } from '@/components/ui/Container'
import { Eyebrow } from '@/components/ui/Eyebrow'
import { connectWallet, disconnectWallet, getWalletSession, subscribePairing, subscribeWallet } from '@/lib/wallet'
import { destinationAfterConnect } from '@/lib/session'

type Failure = 'cancelled' | 'not-found'

const readAccount = () => getWalletSession()?.accountId ?? null

function failureFor(err: unknown): Failure {
  return (err as { code?: unknown } | null)?.code === 'cancelled' ? 'cancelled' : 'not-found'
}

const FAILURE_TEXT: Record<Failure, string> = {
  cancelled: 'The pairing was cancelled in HashPack. Nothing was connected.',
  'not-found': "HashPack didn't answer. Install HashPack or open it, approve the pairing, then try again.",
}

export function ConnectView({ configured }: { configured: boolean }) {
  const router = useRouter()
  const account = useSyncExternalStore(subscribeWallet, readAccount, () => null)
  const [connecting, setConnecting] = useState(false)
  const [failure, setFailure] = useState<Failure>()
  const [pairing, setPairing] = useState<string>()
  const attempts = useRef(0)

  useEffect(
    () => subscribePairing((uri) => setPairing(uri.startsWith('wc:') ? uri : undefined)),
    [],
  )

  async function connect() {
    const mine = ++attempts.current
    const current = () => mine === attempts.current
    setFailure(undefined)
    setPairing(undefined)
    setConnecting(true)
    try {
      const { accountId } = await connectWallet()
      if (current()) router.replace(destinationAfterConnect(accountId))
    } catch (err) {
      if (!current()) return
      setPairing(undefined)
      setFailure(failureFor(err))
    } finally {
      if (current()) setConnecting(false)
    }
  }

  return (
    <Container className="grid flex-1 items-start gap-10 py-12 md:grid-cols-2 md:gap-16 md:py-24">
      <section className="flex flex-col gap-6">
        <Eyebrow>Sign in</Eyebrow>
        <h1 className="text-display-md text-paper">Your wallet is your account</h1>
        <dl className="flex flex-col gap-6 text-[15px] leading-6 text-muted">
          <div>
            <dt className="text-paper">Why a wallet</dt>
            <dd>There are no passwords or emails. Your HashPack account identifies you and signs your entries.</dd>
          </div>
          <div>
            <dt className="text-paper">What it signs</dt>
            <dd>A 0.5 HBAR entry for a round, and nothing else.</dd>
          </div>
          <div>
            <dt className="text-paper">What it never does</dt>
            <dd>It never holds your keys, never approves other transfers, and never moves funds without your signature on an entry.</dd>
          </div>
        </dl>
      </section>

      <Card variant="panel" className="flex w-full flex-col gap-5 md:justify-self-end">
        {!configured ? (
          <>
            <h2 className="text-headline text-paper">Wallet connect is not configured on this deployment</h2>
            <p className="text-sm leading-6 text-muted">
              Sign-in needs a WalletConnect project ID, and this deployment does not have one. You can still look around as a spectator.
            </p>
            <Button href="/app" variant="secondary">
              Continue as spectator
            </Button>
          </>
        ) : account ? (
          <>
            <h2 className="text-headline text-paper">Connected</h2>
            <p className="font-mono text-sm text-soft">{account}</p>
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => router.replace(destinationAfterConnect(account))}>Continue</Button>
              <Button variant="tertiary" onClick={() => void disconnectWallet()}>
                Sign out
              </Button>
            </div>
          </>
        ) : (
          <>
            <h2 className="text-headline text-paper">{connecting ? 'Waiting for HashPack' : 'Connect HashPack'}</h2>
            {connecting && <p className="text-sm leading-6 text-muted">Approve the pairing in HashPack. This page moves on when it is approved.</p>}
            {failure && (
              <p role="alert" className="text-sm leading-6 text-paper">
                {FAILURE_TEXT[failure]}
              </p>
            )}
            {connecting && pairing && (
              <div className="flex flex-col gap-2">
                <code className="break-all text-xs text-muted">{pairing}</code>
                <a href={pairing} className="inline-flex min-h-11 items-center text-sm text-primary-hover underline-offset-4 hover:underline md:min-h-10">
                  Open pairing link
                </a>
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              {connecting ? (
                <Button loading>Connecting</Button>
              ) : (
                <Button onClick={connect}>{failure ? 'Try again' : 'Connect HashPack'}</Button>
              )}
              <Button href="/app" variant="secondary">
                Continue as spectator
              </Button>
            </div>
            {!connecting && (
              <Button href="/onboarding" variant="tertiary" className="self-start">
                New player? Set up your wallet
              </Button>
            )}
          </>
        )}
      </Card>
    </Container>
  )
}
