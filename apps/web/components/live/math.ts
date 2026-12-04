import { isFlat, moveBps } from '@ghost/protocol/score'
import type { ChartPoint } from '../chart/data'
import type { Choice, Prices, RoundState } from '../../lib/api.types'

type Sample = Prices['samples'][number]

export function moveText(bps: number): string {
  return isFlat(bps) ? 'FLAT' : `${bps > 0 ? '+' : ''}${bps} bps`
}

function window(samples: Sample[], fromMs: number, toMs: number) {
  return samples.map((s) => ({ t: Date.parse(s.ts), price: s.price })).filter((s) => s.t >= fromMs && s.t <= toMs)
}

export function movePoints(open: string, samples: Sample[], fromMs: number, toMs: number): ChartPoint[] {
  return window(samples, fromMs, toMs).map((s) => ({ t: s.t, v: moveBps(open, s.price) }))
}

export function pricePoints(samples: Sample[], fromMs: number, toMs: number): ChartPoint[] {
  return window(samples, fromMs, toMs).map((s) => ({ t: s.t, v: Number(s.price) }))
}

export function playerLine(points: ChartPoint[], choice: Choice): ChartPoint[] {
  return points.map((p) => ({ t: p.t, v: choice === 'UP' ? p.v : 0 - p.v }))
}

export function timeLeft(closesAtMs: number, serverNowMs: number): number {
  return Math.max(0, closesAtMs - serverNowMs)
}

export function shouldPoll(state: RoundState): boolean {
  return state === 'entry' || state === 'racing' || state === 'closed'
}
