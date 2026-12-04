import { moveBps } from '@ghost/protocol/score'
import { ApiError, getPrices, getRound } from '../../lib/api'
import type { Prices, Round } from '../../lib/api.types'
import type { ChartPoint } from '../chart/data'
import { movePoints, pricePoints, shouldPoll } from './math'

export type Failure = { message: string; hint: string }

export type LiveView = {
  round: Round
  price: ChartPoint[]
  move: ChartPoint[]
  choice: 'UP' | 'DOWN' | null
}

export type RaceStep = { kind: 'reveal' } | { kind: 'view'; view: LiveView; poll: boolean; error: Failure | null }

type Deps = { getRound: typeof getRound; getPrices: typeof getPrices }
type Sample = Prices['samples'][number]

const DECIMAL = /^\d+(\.\d+)?$/

export function failure(err: unknown, message: string): Failure {
  return err instanceof ApiError ? { message: err.message, hint: err.hint } : { message, hint: 'Try again in a few seconds.' }
}

export async function readRace(id: string, account: string | null, deps: Deps = { getRound, getPrices }): Promise<RaceStep> {
  const round = await deps.getRound(id)
  if (round.state === 'revealed' || round.state === 'void') return { kind: 'reveal' }
  let samples: Sample[] = []
  let error: Failure | null = null
  try {
    samples = (await deps.getPrices()).samples
  } catch (err) {
    error = failure(err, 'Could not load the price history.')
  }
  const usable = samples.filter((s) => DECIMAL.test(s.price))
  if (usable.length < samples.length) {
    error = { message: 'Some price samples were skipped.', hint: 'The price history returned a value that is not a decimal.' }
  }
  const from = Date.parse(round.opensAt)
  const to = Date.parse(round.closesAt)
  const open = round.openQuote?.price ?? null
  const move = open ? movePoints(open, usable, from, to) : []
  const price = pricePoints(usable, from, to)
  if (open && round.closeQuote) {
    move.push({ t: to, v: moveBps(open, round.closeQuote.price) })
    price.push({ t: to, v: Number(round.closeQuote.price) })
  }
  const choice = round.picks.find((p) => p.player === account)?.choice ?? null
  return {
    kind: 'view',
    view: { round, price, move, choice },
    poll: shouldPoll(round.state),
    error,
  }
}
