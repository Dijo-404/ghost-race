import { brierScore, isFlat, moveBps, outcomeFor, sideCorrect } from '@ghost/protocol/score'
import type {
  Choice,
  Dir,
  Outcome,
  RaceId,
  RaceResultMessage,
  ResultMessage,
  SettleMessage,
  VoidReason,
  VoidResultMessage,
} from '@ghost/protocol/types'

export { isFlat, moveBps }

export type PickInput = { player: string; choice: Choice }
export type SettleOutcome = Outcome | 'void'
export type Settle = Omit<SettleMessage, 'outcome'> & { outcome: SettleOutcome }

export function buildRaceResult(input: {
  id: RaceId
  openPrice: string
  closePrice: string
  dir: Dir
  pUp: number
  picks: PickInput[]
}): { result: ResultMessage; settles: Settle[] } {
  const move = moveBps(input.openPrice, input.closePrice)
  const ghostCorrect = sideCorrect(input.dir, move)
  const result: RaceResultMessage = {
    v: 1,
    type: 'result',
    id: input.id,
    status: 'ok',
    moveBps: move,
    flat: isFlat(move),
    ghostDir: input.dir,
    ghostCorrect,
    brier: Math.round(brierScore(input.pUp, move) * 1e4) / 1e4,
  }
  const settles = input.picks.map((pick) =>
    settle(input.id, pick.player, outcomeFor(sideCorrect(pick.choice, move), ghostCorrect), null),
  )
  return { result, settles }
}

export function buildVoidResult(input: {
  id: RaceId
  reason: VoidReason
  picks: PickInput[]
}): { result: ResultMessage; settles: Settle[] } {
  const result: VoidResultMessage = { v: 1, type: 'result', id: input.id, status: 'void', reason: input.reason }
  return { result, settles: input.picks.map((pick) => settle(input.id, pick.player, 'void', null)) }
}

// shortcut: types.ts Outcome lacks 'void', drop the cast once the protocol type includes it
export function settleMessage(s: Settle): SettleMessage {
  return s as SettleMessage
}

function settle(id: RaceId, player: string, outcome: SettleOutcome, refundTx: string | null): Settle {
  return { v: 1, type: 'settle', id, player, outcome, refundTx }
}
