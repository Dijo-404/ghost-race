'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Eyebrow } from '@/components/ui/Eyebrow'
import { env } from '@/lib/env'
import { markSeen } from '@/lib/session'
import { connectWallet, subscribePairing, subscribeWallet, type WalletState } from '@/lib/wallet'
import { FAUCET_URL, RAIL, nextStep, type Step } from './steps'

const SKIP_KEY = 'ghost-race:onboard-skipped'
const CONTINUED_KEY = 'ghost-race:onboard-continued'
const CONNECT_FAILED = "Couldn't connect HashPack. Open HashPack, approve the pairing, then try again."

const progressListeners = new Set<() => void>()
const subscribeProgress = (listener: () => void) => {
  progressListeners.add(listener)
  return () => {
    progressListeners.delete(listener)
  }
}
const readSkipped = () => sessionStorage.getItem(SKIP_KEY) === '1'
const readContinued = () => sessionStorage.getItem(CONTINUED_KEY) === '1'
const noServerValue = () => false

export function OnboardFlow() {
  const [wallet, setWallet] = useState<WalletState>({ status: 'disconnected' })
  const skipped = useSyncExternalStore(subscribeProgress, readSkipped, noServerValue)
  const continued = useSyncExternalStore(subscribeProgress, readContinued, noServerValue)
  const [failed, setFailed] = useState(false)
  const [pairing, setPairing] = useState<string>()
  const attempts = useRef(0)

  useEffect(() => subscribeWallet(setWallet), [])
  useEffect(
    () => subscribePairing((uri) => setPairing(uri.startsWith('wc:') ? uri : undefined)),
    [],
  )

  const session = wallet.status === 'connected' ? { accountId: wallet.accountId } : null
  const current = nextStep(session, skipped)
  const step: Step = current === 'account' && continued ? 'connect' : current
  const currentIndex = RAIL.findIndex((r) => r.step === step)

  function setStepContinued(next: boolean) {
    sessionStorage.setItem(CONTINUED_KEY, next ? '1' : '0')
    progressListeners.forEach((listener) => listener())
  }

  function unskip() {
    sessionStorage.removeItem(SKIP_KEY)
    setStepContinued(true)
  }

  async function connect() {
    const mine = ++attempts.current
    setFailed(false)
    setPairing(undefined)
    try {
      await connectWallet()
    } catch {
      if (mine !== attempts.current) return
      setPairing(undefined)
      setFailed(true)
    }
  }

  function leave() {
    sessionStorage.setItem(SKIP_KEY, '1')
    if (session) markSeen(session.accountId)
  }

  const title = RAIL[currentIndex]?.title ?? ''

  return (
    <div className="grid gap-8 md:grid-cols-[240px_minmax(0,1fr)] md:gap-12">
      <nav aria-label="Setup progress">
        <ol className="flex flex-col gap-1">
          {RAIL.map((item, index) => {
            const state =
              index < currentIndex ? (skipped && !session ? 'Skipped' : 'Done') : index === currentIndex ? 'Current' : 'Next'
            return (
              <li
                key={item.step}
                aria-current={index === currentIndex ? 'step' : undefined}
                className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm ${
                  index === currentIndex ? 'bg-surface-2 text-paper' : 'text-muted'
                }`}
              >
                <span className="tnum w-5 text-xs text-faint">{index + 1}</span>
                <span className="flex-1">{item.label}</span>
                <span className="text-xs text-faint">{state}</span>
              </li>
            )
          })}
        </ol>
      </nav>

      <div className="flex min-w-0 flex-col gap-6">
        <Card variant="panel" className="flex flex-col gap-5">
          <Eyebrow>
            Step {currentIndex + 1} of {RAIL.length}
          </Eyebrow>
          <h2 className="text-headline text-paper">{title}</h2>

          {step === 'account' && (
            <>
              <p className="text-[15px] leading-6 text-muted">
                Create a Hedera testnet account, then get free test HBAR from the faucet.
              </p>
              <div>
                <Button href={FAUCET_URL} target="_blank" rel="noopener noreferrer" variant="secondary">
                  Open the Hedera faucet
                </Button>
              </div>
              <div>
                <Button onClick={() => setStepContinued(true)}>Continue</Button>
              </div>
            </>
          )}

          {step === 'connect' && (
            <>
              <p className="text-[15px] leading-6 text-muted">
                Connect HashPack so your entries are signed by your own account.
              </p>
              {env.walletConnectProjectId ? (
                <div>
                  <Button loading={wallet.status === 'connecting'} onClick={connect}>
                    {wallet.status === 'connecting' ? 'Connecting' : 'Connect HashPack'}
                  </Button>
                </div>
              ) : (
                <p className="text-sm leading-6 text-muted">
                  Wallet connect is not set up on this deployment, so there is nothing to connect yet. Use Skip setup below to look around.
                </p>
              )}
              {wallet.status === 'connecting' && pairing && (
                <div className="flex flex-col gap-2">
                  <p className="text-sm text-muted">
                    Approve the pairing in HashPack. If nothing opened, copy this link into HashPack.
                  </p>
                  <code className="break-all text-xs text-muted">{pairing}</code>
                  <div className="flex flex-wrap gap-3">
                    <Button variant="secondary" onClick={() => void navigator.clipboard?.writeText(pairing).catch(() => {})}>
                      Copy pairing link
                    </Button>
                    <a href={pairing} className="inline-flex min-h-11 items-center rounded-lg border border-edge-strong bg-surface-2 px-4 text-sm font-medium text-paper hover:bg-surface-3 md:min-h-10">
                      Open pairing link
                    </a>
                  </div>
                </div>
              )}
              {failed && (
                <p role="alert" className="text-sm text-paper">
                  {CONNECT_FAILED}
                </p>
              )}
              <div>
                <Button variant="secondary" onClick={() => setStepContinued(false)}>
                  Back
                </Button>
              </div>
            </>
          )}

          {step === 'play' && (
            <>
              {session ? (
                <p className="font-mono text-sm text-soft">Connected as {session.accountId}</p>
              ) : (
                <p className="text-[15px] leading-6 text-muted">You skipped wallet setup. You can connect from the sign-in page at any time.</p>
              )}
              <p className="text-[15px] leading-6 text-muted">
                Pick UP, DOWN or SIT on the dashboard when an entry window is open.
              </p>
              <div className="flex flex-wrap gap-3">
                <Button href="/app" onClick={leave}>
                  Go to the dashboard
                </Button>
                {!session && (
                  <Button variant="secondary" onClick={unskip}>
                    Back
                  </Button>
                )}
              </div>
            </>
          )}
        </Card>

        {step !== 'play' && (
          <Link
            href="/app"
            onClick={leave}
            className="inline-flex min-h-11 items-center text-sm text-muted underline-offset-4 hover:text-paper hover:underline md:min-h-10"
          >
            Skip setup
          </Link>
        )}
      </div>
    </div>
  )
}
