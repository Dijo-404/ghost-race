import { ApiError } from '../../lib/api'
import type { Choice, CurrentRound, PickRequest, PickResponse, Prices } from '../../lib/api.types'
import type { PayState, PayStep } from '../../lib/pay'
import type { WalletSession } from '../../lib/wallet'
import type { ChartPoint } from '../chart/data'
import { clockOffset } from './format'
import type { PickView } from './RaceHome'

export type Notice = { message: string; hint: string }
export type PickState = PickView & { roundId: string; owner: string | null }
// Keyed by owner and round, so an account only ever reads its own picks.
export type PickBook = Record<string, PickState>
export type Samples = Prices['samples']

export function noticeOf(err: unknown, fallback: Notice): Notice {
  return err instanceof ApiError ? { message: err.message, hint: err.hint } : fallback
}

export type LoadDeps = {
  getCurrentRound: () => Promise<CurrentRound>
  getPrices: () => Promise<Prices>
  now: () => number
}

export type Loaded = { round: CurrentRound; offset: number; samples: Samples | null }

// A failed price fetch keeps the round on screen; the chart then falls back to the open quote.
export async function loadRound(deps: LoadDeps): Promise<Loaded> {
  const round = await deps.getCurrentRound()
  const offset = clockOffset(round.serverTime, deps.now())
  const samples = await deps.getPrices().then(
    (p) => p.samples,
    () => null,
  )
  return { round, offset, samples }
}

export function priceSeries(samples: Samples | null, quote: CurrentRound['openQuote']): ChartPoint[] {
  if (samples && samples.length > 0) {
    return samples
      .map((s) => ({ t: Date.parse(s.ts), v: Number(s.price) }))
      .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
  }
  if (!quote) return []
  return [{ t: Number(quote.ref.consensusTimestamp.split('.')[0]) * 1000, v: Number(quote.price) }]
}

export const MOCK_PLAYER = '0.0.123456'

export type PlayerDeps = {
  session: () => WalletSession | null
  connect: () => Promise<WalletSession>
  walletConfigured: boolean
  devAccount: string
  useMock: boolean
}

export type OwnerDeps = Omit<PlayerDeps, 'connect'>

// The account a pick is made for without connecting: the wallet session, else the mock or dev player.
export function currentOwner(deps: OwnerDeps): string | null {
  const session = deps.session()
  if (session) return session.accountId
  if (deps.useMock) return deps.devAccount || MOCK_PLAYER
  return deps.walletConfigured ? null : deps.devAccount || null
}

// A dev account only stands in when no wallet is configured, so the body's player is the account that pays. Mock mode never connects.
export async function resolvePlayer(deps: PlayerDeps): Promise<string | null> {
  const owner = currentOwner(deps)
  if (owner) return owner
  if (deps.walletConfigured) return deps.connect().then((s) => s.accountId, () => null)
  return null
}

const pickKey = (owner: string | null, roundId: string): string => JSON.stringify([owner, roundId])

const isLocked = (p: PickView): boolean => p.paid === true || p.locked === true || p.status === 'sent'

// A pick made before its account was known is filed under no owner until the player resolves, then moves to that owner.
// A lock is only replaced by another lock, except that a payment known not to have been taken releases its sending lock.
export function recordPick(book: PickBook, roundId: string, owner: string | null, { release, ...view }: PickView): PickBook {
  const key = pickKey(owner, roundId)
  const prev = book[key]
  const released = release === true && prev?.status === 'sending'
  if (prev && isLocked(prev) && !isLocked(view) && !released) return book
  const next: PickBook = { ...book, [key]: { ...view, roundId, owner } }
  if (owner) delete next[pickKey(null, roundId)]
  return next
}

// A pick is only ever read under the account that paid it, so another account or no account never sees it.
// An in-flight pick made before the account was known shows on the account that connects for it.
export function pickView(book: PickBook, round: CurrentRound | null, owner: string | null): PickView {
  if (!round) return { status: 'idle' }
  const own = book[pickKey(owner, round.id)]
  if (own) return own
  const pending = book[pickKey(null, round.id)]
  return owner && pending?.status === 'sending' ? pending : { status: 'idle' }
}

// With no account, a lock on this round may belong to the account still restoring, so no pick is offered until one connects.
// Once the wallet is not restoring (signed out, or past the restore window) the lock is held without a connect prompt to wait on.
export function pickShown(book: PickBook, round: CurrentRound | null, owner: string | null, restoring: boolean): PickView {
  if (round?.state === 'entry' && owner === null && Object.values(book).some((p) => p.roundId === round.id && isLocked(p))) {
    if (restoring) return { status: 'sending', message: 'Checking your wallet.' }
    return { status: 'failed', message: 'Connect your wallet to continue.', needsWallet: true, locked: true }
  }
  return pickView(book, round, owner)
}

const LOCK_KEY = 'ghost-race:picks'

function sessionStore(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null
  } catch {
    return null
  }
}

// Only a paid or sent pick locks the round, so only those survive a reload, and only for the round on screen.
export function lockedPicks(book: PickBook, roundId: string): PickBook {
  return Object.fromEntries(Object.entries(book).filter(([, p]) => p.roundId === roundId && isLocked(p)))
}

const UNCONFIRMED_MESSAGE = 'The payment was sent but the API could not confirm it. Do not pay again. Check HashPack first.'

// A payment in flight when the page reloaded can no longer settle here, so it reads as the unconfirmed failure.
export function readLocks(): PickBook {
  try {
    const raw = sessionStore()?.getItem(LOCK_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (!parsed || typeof parsed !== 'object') return {}
    return Object.fromEntries(
      Object.entries(parsed as PickBook).map(([key, p]) => [
        key,
        p.status === 'sending' && p.paid ? { ...p, status: 'failed', message: UNCONFIRMED_MESSAGE } : p,
      ]),
    )
  } catch {
    return {}
  }
}

export function writeLocks(book: PickBook, roundId: string): void {
  try {
    sessionStore()?.setItem(LOCK_KEY, JSON.stringify(lockedPicks(book, roundId)))
  } catch {
    // Storage blocked or full: the lock still holds for this page, just not across a reload.
  }
}

export type PickDeps = {
  payEntry: (roundId: string, body: PickRequest, onState: (s: PayState) => void) => Promise<PickResponse>
  player: () => Promise<string | null>
  book?: () => PickBook
  owner?: () => string | null
}

const BUSY_VIEW: PickView = { status: 'failed', message: 'A payment is already in progress. Wait for it to finish.' }
const ALREADY_PICKED_VIEW: PickView = { status: 'failed', message: 'You already picked this round. Nothing was charged.', locked: true }

// The account's existing paid or sent pick for this round, if any.
function lockFor(book: PickBook, roundId: string, owner: string): PickView | null {
  const held = book[pickKey(owner, roundId)]
  return held && isLocked(held) ? held : null
}

// The owner is null until the player resolves; every later report carries that owner.
// transient: a notice for the tapping account only, never stored in the book.
export type PickReport = (owner: string | null, view: PickView, transient?: boolean) => void

const STEP_MESSAGE: Partial<Record<PayStep, string>> = {
  connecting: 'Connecting your wallet.',
  signing: 'Confirm the payment in HashPack.',
  settling: 'Settling your payment.',
}

// Returns a picker whose in-flight guard stops a double tap from paying twice.
export function createPicker(deps: PickDeps) {
  let busy = false
  const book = deps.book ?? (() => ({}))
  const signedIn = deps.owner ?? (() => null)
  return async function choose(round: CurrentRound, choice: Choice, report: PickReport): Promise<void> {
    if (round.state !== 'entry') return
    if (busy) {
      report(signedIn(), BUSY_VIEW, true)
      return
    }
    busy = true
    let owner: string | null = null
    let failed = false
    let paid = false
    try {
      report(null, { status: 'sending' })
      const player = await deps.player()
      owner = player
      if (!player) {
        failed = true
        report(null, {
          status: 'failed',
          message: 'No player account.',
          hint: 'Connect a wallet, then pick again.',
          needsWallet: true,
        })
        return
      }
      const held = lockFor(book(), round.id, player)
      if (held) {
        report(player, held)
        return
      }
      await deps.payEntry(round.id, { choice, player }, (s) => {
        // 'settling' follows the signed payment, so a failure that may have moved HBAR must not allow a second payment.
        if (s.step === 'settling') paid = true
        if (s.step === 'failed') {
          if (s.notTaken) paid = false
          failed = true
          report(player, { status: 'failed', message: s.message ?? 'Could not send your pick.', paid, ...(s.notTaken && { release: true }) })
        } else if (STEP_MESSAGE[s.step]) {
          report(player, { status: 'sending', message: STEP_MESSAGE[s.step], ...(paid && { paid }) })
        }
      })
      report(player, { status: 'sent' })
    } catch (err) {
      // A settled payment already reported its own failure with paid, so only a refusal before payment gets the calm view.
      if (err instanceof ApiError && err.code === 'ALREADY_PICKED') {
        if (!paid) report(owner, ALREADY_PICKED_VIEW)
      } else if (err instanceof ApiError && err.code === 'PICK_IN_PROGRESS') {
        // Not transient: a report for this owner also clears the null-owner sending lock, which a busy notice would leave behind.
        if (!paid) report(owner, { status: 'failed', message: err.message, hint: err.hint })
      } else if (!failed) report(owner, { status: 'failed', message: 'Could not send your pick.', hint: 'Try again.', paid })
    } finally {
      busy = false
    }
  }
}
