import { ApiError } from '../../lib/api'
import type { Choice, CurrentRound, PickRequest, PickResponse, Prices } from '../../lib/api.types'
import type { PayState, PayStep } from '../../lib/pay'
import type { WalletSession } from '../../lib/wallet'
import type { ChartPoint } from '../chart/data'
import { clockOffset } from './format'
import type { PickView } from './RaceHome'

export type Notice = { message: string; hint: string }
export type PickState = PickView & { roundId: string; account: string | null }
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

// A dev account only stands in when no wallet is configured, so the body's player is the account that pays. Mock mode never connects.
export async function resolvePlayer(deps: PlayerDeps): Promise<string | null> {
  const session = deps.session()
  if (session) return session.accountId
  if (deps.useMock) return deps.devAccount || MOCK_PLAYER
  if (deps.walletConfigured) return deps.connect().then((s) => s.accountId, () => null)
  return deps.devAccount || (deps.useMock ? MOCK_PLAYER : null)
}

// A pick belongs to the account that paid it, so another account or a disconnected view never shows it.
export function pickView(pick: PickState | null, round: CurrentRound | null, account: string | null): PickView {
  return pick && round && pick.roundId === round.id && pick.account === account ? pick : { status: 'idle' }
}

export type PickDeps = {
  payEntry: (roundId: string, body: PickRequest, onState: (s: PayState) => void) => Promise<PickResponse>
  player: () => Promise<string | null>
}

const STEP_MESSAGE: Partial<Record<PayStep, string>> = {
  connecting: 'Connecting your wallet.',
  signing: 'Confirm the payment in HashPack.',
  settling: 'Settling your payment.',
}

// Returns a picker whose in-flight guard stops a double tap from paying twice.
export function createPicker(deps: PickDeps) {
  let busy = false
  return async function choose(round: CurrentRound, choice: Choice, report: (p: PickView) => void): Promise<void> {
    if (round.state !== 'entry' || busy) return
    busy = true
    let failed = false
    let paid = false
    try {
      report({ status: 'sending' })
      const player = await deps.player()
      if (!player) {
        failed = true
        report({
          status: 'failed',
          message: 'No player account.',
          hint: 'Connect a wallet, then pick again.',
          needsWallet: true,
        })
        return
      }
      await deps.payEntry(round.id, { choice, player }, (s) => {
        // 'settling' follows the signed payment, so a failure that may have moved HBAR must not allow a second payment.
        if (s.step === 'settling') paid = true
        if (s.step === 'failed') {
          if (s.notTaken) paid = false
          failed = true
          report({ status: 'failed', message: s.message ?? 'Could not send your pick.', paid })
        } else if (STEP_MESSAGE[s.step]) {
          report({ status: 'sending', message: STEP_MESSAGE[s.step] })
        }
      })
      report({ status: 'sent' })
    } catch {
      if (!failed) report({ status: 'failed', message: 'Could not send your pick.', hint: 'Try again.' })
    } finally {
      busy = false
    }
  }
}
