'use client'

import Link from 'next/link'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { connectWallet, subscribePairing, subscribeWallet, type WalletState } from '../../lib/wallet'
import { FAUCET_URL, nextStep } from './steps'

const SKIP_KEY = 'ghost-race:onboard-skipped'
const CONNECT_FAILED = "Couldn't connect HashPack. Open HashPack, approve the pairing, then try again."
const BUTTON = 'min-h-11 rounded-md border border-line px-4 text-sm font-semibold text-paper disabled:text-muted'
const HEADING = 'text-lg font-semibold'

const noSubscribe = () => () => {}
const readSkipped = () => sessionStorage.getItem(SKIP_KEY) === '1'

export function OnboardFlow() {
  const [wallet, setWallet] = useState<WalletState>({ status: 'disconnected' })
  const skipped = useSyncExternalStore(noSubscribe, readSkipped, () => false)
  const [continued, setContinued] = useState(false)
  const [failed, setFailed] = useState(false)
  const [pairing, setPairing] = useState<string>()

  useEffect(() => subscribeWallet(setWallet), [])
  useEffect(
    () => subscribePairing((uri) => setPairing(uri.startsWith('wc:') ? uri : undefined)),
    [],
  )

  const session = wallet.status === 'connected' ? { accountId: wallet.accountId } : null
  const current = nextStep(session, skipped)
  const step = current === 'account' && continued ? 'connect' : current

  async function connect() {
    setFailed(false)
    setPairing(undefined)
    try {
      await connectWallet()
    } catch {
      setFailed(true)
    }
  }

  return (
    <div className="flex flex-col gap-8">
      {step !== 'play' && (
        <section aria-labelledby="onboard-account" className="flex flex-col gap-3">
          <h2 id="onboard-account" className={HEADING}>1. Get a testnet account and HBAR</h2>
          {step === 'account' && (
            <>
              <p className="text-sm text-muted">Create a Hedera testnet account, then get free test HBAR from the faucet.</p>
              <a
                href={FAUCET_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={`${BUTTON} inline-flex items-center`}
              >
                Open the Hedera faucet
              </a>
              <button type="button" className={BUTTON} onClick={() => setContinued(true)}>
                Continue
              </button>
            </>
          )}
        </section>
      )}

      {step !== 'play' && (
        <section aria-labelledby="onboard-connect" className="flex flex-col gap-3">
          <h2 id="onboard-connect" className={HEADING}>2. Connect HashPack</h2>
          {step === 'connect' && (
            <>
              <button
                type="button"
                className={BUTTON}
                onClick={connect}
                disabled={wallet.status === 'connecting'}
              >
                {wallet.status === 'connecting' ? 'Connecting…' : 'Connect HashPack'}
              </button>
              {pairing && (
                <div className="flex flex-col gap-2">
                  <p className="text-sm text-muted">Approve the pairing in HashPack. If nothing opened, copy this link into HashPack.</p>
                  <code className="break-all text-xs text-muted">{pairing}</code>
                  <button
                    type="button"
                    className={BUTTON}
                    onClick={() => void navigator.clipboard?.writeText(pairing).catch(() => {})}
                  >
                    Copy pairing link
                  </button>
                  <a href={pairing} className={`${BUTTON} inline-flex items-center`}>
                    Open pairing link
                  </a>
                </div>
              )}
              {failed && <p role="alert" className="text-sm text-paper">{CONNECT_FAILED}</p>}
            </>
          )}
        </section>
      )}

      <section aria-labelledby="onboard-play" className="flex flex-col gap-3">
        <h2 id="onboard-play" className={HEADING}>3. Play</h2>
        {session && <p className="text-sm text-muted">Connected as {session.accountId}</p>}
        <Link href="/" className={`${BUTTON} inline-flex items-center`}>
          Start playing
        </Link>
      </section>

      <Link
        href="/"
        onClick={() => sessionStorage.setItem(SKIP_KEY, '1')}
        className="inline-flex min-h-11 items-center justify-center text-sm text-muted underline"
      >
        Skip
      </Link>
    </div>
  )
}
