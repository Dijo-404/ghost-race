import type { Choice } from '../../lib/api.types'

export const SWIPE_PX = 40

// Screen y grows downwards, so a negative dy is an upward swipe.
export function swipeChoice(dx: number, dy: number): Choice | 'SIT' | null {
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (Math.max(ax, ay) < SWIPE_PX) return null
  if (ay >= ax) return dy < 0 ? 'UP' : 'DOWN'
  return dx < 0 ? 'SIT' : null
}
