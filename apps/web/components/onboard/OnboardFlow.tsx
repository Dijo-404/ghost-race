'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { NewTab } from '@/components/ui/NewTab'
import { Eyebrow } from '@/components/ui/Eyebrow'
import { hbarFromTinybar } from '@/components/race/format'
import { getCurrentRound } from '@/lib/api'
import type { CurrentRound } from '@/lib/api.types'
import { readHbarBalance, type HbarBalance } from '@/lib/balance'
import { env } from '@/lib/env'
import { markSeen } from '@/lib/session'
import { connectWallet, subscribePairing, subscribeWallet, type WalletState } from '@/lib/wallet'
import { FAUCET_URL, RAIL, currentStep, entryNote, type Step } from './steps'

const SKIP_KEY = 'ghost-race:onboard-skipped'
const STEP_KEY = 'ghost-race:onboard-step'
const FUNDED_KEY = 'ghost-race:onboard-funded'
const CONNECT_FAILED = "Couldn't connect HashPack. Open HashPack, approve the pairing, then try again."
const ROUND_POLL_MS = 5000

const progressListeners = new Set<() => void>()
const subscribeProgress = (listener: () => void) => {
  progressListeners.add(listener)
  return () => {
    progressListeners.delete(listener)
  }
}
const notifyProgress = () => progressListeners.forEach((listener) => listener())
const readSkipped = () => sessionStorage.getItem(SKIP_KEY) === '1'
const readFunded = () => sessionStorage.getItem(FUNDED_KEY) === '1'
const readStored = (): Step | null => {
  const value = sessionStorage.getItem(STEP_KEY)
  return value === 'connect' || value === 'fund' || value === 'play' ? value : null
}
const noServerValue = () => false
const noStoredStep = () => null

function setStored(next: Step) {
  sessionStorage.setItem(STEP_KEY, next)
  notifyProgress()
}

export function OnboardFlow() {
  const [wallet, setWallet] = useState<WalletState>({ status: 'disconnected' })
  const skipped = useSyncExternalStore(subscribeProgress, readSkipped, noServerValue)
  const funded = useSyncExternalStore(subscribeProgress, readFunded, noServerValue)
  const stored = useSyncExternalStore(subscribeProgress, readStored, noStoredStep)
  const [failed, setFailed] = useState(false)
  const [pairing, setPairing] = useState<string>()
  const [balanceFor, setBalanceFor] = useState<{ account: string; result: HbarBalance } | null>(null)
  const [checking, setChecking] = useState(false)
  const [round, setRound] = useState<{ round: CurrentRound; offset: number } | null | undefined>(undefined)
  const [nowMs, setNowMs] = useState(0)
  const attempts = useRef(0)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const movedOnce = useRef(false)

  useEffect(() => subscribeWallet(setWallet), [])
  useEffect(
    () => subscribePairing((uri) => setPairing(uri.startsWith('wc:') ? uri : undefined)),
    [],
  )

  const session = wallet.status === 'connected' ? { accountId: wallet.accountId } : null
  const step = currentStep(session, skipped, stored)
  const currentIndex = RAIL.findIndex((r) => r.step === step)

  useEffect(() => {
    if (!movedOnce.current) {
      movedOnce.current = true
      return
    }
    headingRef.current?.focus()
  }, [step])

  const accountId = session?.accountId
  const balance: HbarBalance | 'checking' =
    accountId && balanceFor?.account === accountId ? balanceFor.result : 'checking'
  useEffect(() => {
    if (step !== 'fund' || !accountId) return
    let alive = true
    void readHbarBalance(accountId).then((result) => {
      if (alive) setBalanceFor({ account: accountId, result })
    })
    return () => {
      alive = false
    }
  }, [step, accountId])

  useEffect(() => {
    if (step !== 'play') return
    let alive = true
    async function load() {
      try {
        const loaded = await getCurrentRound()
        if (!alive) return
        const now = Date.now()
        setRound({ round: loaded, offset: Date.parse(loaded.serverTime) - now })
        setNowMs(now)
      } catch {
        if (alive) setRound(null)
      }
    }
    void load()
    const poll = setInterval(load, ROUND_POLL_MS)
    const tick = setInterval(() => setNowMs(Date.now()), 1000)
    return () => {
      alive = false
      clearInterval(poll)
      clearInterval(tick)
    }
  }, [step])

  async function confirmFunds() {
    if (!accountId) return
    setChecking(true)
    const result = await readHbarBalance(accountId)
    setBalanceFor({ account: accountId, result })
    setChecking(false)
    if (result.state === 'known' && result.tinybar !== '0') {
      sessionStorage.setItem(FUNDED_KEY, '1')
      setStored('play')
    }
  }

  // Going back to the wallet step drops any pairing in flight so a late approval cannot leave a stale session.
  function backToConnect() {
    attempts.current++
    setFailed(false)
    setPairing(undefined)
    sessionStorage.removeItem(SKIP_KEY)
    setStored('connect')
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
            const done = item.step === 'connect' ? session !== null : item.step === 'fund' ? funded : false
            const state =
              index < currentIndex ? (done ? 'Done' : 'Skipped') : index === currentIndex ? 'Current' : 'Next'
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
          <h2 ref={headingRef} tabIndex={-1} className="text-headline text-paper focus:outline-none">
            {title}
          </h2>

          {step === 'connect' && (
            <>
              {session ? (
                <>
                  <p className="font-mono text-sm text-soft">Connected as {session.accountId}</p>
                  <div>
                    <Button onClick={() => setStored('fund')}>Continue</Button>
                  </div>
                </>
              ) : (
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
                </>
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
            </>
          )}

          {step === 'fund' && session && (
            <>
              <p className="text-[15px] leading-6 text-muted">
                Open the faucet and ask it for test HBAR for <span className="font-mono text-soft">{session.accountId}</span>. Then press I have HBAR.
              </p>
              <p role="status" className="text-sm text-muted">
                {balance === 'checking' || balance === null
                  ? 'Checking the balance on the Mirror Node.'
                  : balance.state === 'known'
                    ? `Balance: ${hbarFromTinybar(balance.tinybar)}.`
                    : balance.state === 'missing'
                      ? 'No HBAR on this account yet. Use the faucet, then check again.'
                      : 'Balance unknown: the Mirror Node did not answer. Check again in a moment.'}
              </p>
              <div className="flex flex-wrap gap-3">
                <Button href={FAUCET_URL} target="_blank" rel="noopener noreferrer" variant="secondary">
                  Open the Hedera faucet
                  <NewTab />
                </Button>
                <Button loading={checking} onClick={() => void confirmFunds()}>
                  I have HBAR
                </Button>
                <Button variant="secondary" onClick={backToConnect}>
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
              <p role="status" className="text-sm text-soft">
                {round === undefined ? 'Checking the next entry window.' : entryNote(round?.round ?? null, nowMs + (round?.offset ?? 0))}
              </p>
              <div className="flex flex-wrap gap-3">
                <Button href="/app" onClick={leave}>
                  Go to the dashboard
                </Button>
                {!session && (
                  <Button variant="secondary" onClick={backToConnect}>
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
