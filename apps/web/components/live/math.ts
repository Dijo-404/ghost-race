import { moveBps } from '@ghost/protocol/score'
import type { ChartPoint } from '../chart/data'
import type { Choice, Prices, RoundState } from '../../lib/api.types'

type Sample = Prices['samples'][number]

function since(samples: Sample[], fromMs: number) {
  return samples.map((s) => ({ t: Date.parse(s.ts), price: s.price })).filter((s) => s.t >= fromMs)
}

export function movePoints(open: string, samples: Sample[], fromMs: number): ChartPoint[] {
  return since(samples, fromMs).map((s) => ({ t: s.t, v: moveBps(open, s.price) }))
}

export function pricePoints(samples: Sample[], fromMs: number): ChartPoint[] {
  return since(samples, fromMs).map((s) => ({ t: s.t, v: Number(s.price) }))
}

export function playerLine(points: ChartPoint[], choice: Choice): ChartPoint[] {
  return points.map((p) => ({ t: p.t, v: choice === 'UP' ? p.v : 0 - p.v }))
}

export function timeLeft(closesAtMs: number, serverNowMs: number): number {
  return Math.max(0, closesAtMs - serverNowMs)
}

export function shouldPoll(state: RoundState): boolean {
  return state === 'racing' || state === 'closed'
}
