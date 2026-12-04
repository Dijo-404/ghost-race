import { moveBps } from '@ghost/protocol/score'
import { getPrices, getRound } from '../../lib/api'
import type { Round } from '../../lib/api.types'
import type { ChartPoint } from '../chart/data'
import { movePoints, pricePoints, shouldPoll } from './math'

export type LiveView = {
  round: Round
  price: ChartPoint[]
  move: ChartPoint[]
  choice: 'UP' | 'DOWN' | null
}

export type RaceStep = { kind: 'reveal' } | { kind: 'view'; view: LiveView; poll: boolean }

type Deps = { getRound: typeof getRound; getPrices: typeof getPrices }

export async function readRace(id: string, account: string | null, deps: Deps = { getRound, getPrices }): Promise<RaceStep> {
  const round = await deps.getRound(id)
  if (round.state === 'revealed' || round.state === 'void') return { kind: 'reveal' }
  const { samples } = await deps.getPrices()
  const from = Date.parse(round.opensAt)
  const to = Date.parse(round.closesAt)
  const open = round.openQuote?.price ?? null
  const move = open ? movePoints(open, samples, from, to) : []
  const price = pricePoints(samples, from, to)
  if (open && round.closeQuote) {
    move.push({ t: to, v: moveBps(open, round.closeQuote.price) })
    price.push({ t: to, v: Number(round.closeQuote.price) })
  }
  const choice = round.picks.find((p) => p.player === account)?.choice ?? null
  return {
    kind: 'view',
    view: { round, price, move, choice },
    poll: shouldPoll(round.state),
  }
}
