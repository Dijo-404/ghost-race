import { verifyRound, type SwapObservation, type VerifyInput, type VerifyReport } from '@ghost/protocol/verify'
import type { RaceRevealMessage } from '@ghost/protocol/types'
import { tamperedReveal } from './tamper'
import type { SwapRead } from './swap'

export type SwapNote = 'rpc_missing' | 'rpc_error' | 'address_missing' | null
export type SwapOf = (hash: string) => Promise<SwapRead>
export type Check = { report: VerifyReport; swapNote: SwapNote; swapMined: boolean }

// The tampered copy stays in memory: it is only passed to verifyRound, never sent anywhere.
export async function checkRound(
  input: VerifyInput,
  opts: { tamper: boolean; swapOf: SwapOf | null; missing?: Exclude<SwapNote, null> },
): Promise<Check> {
  const reveal = opts.tamper && input.reveal ? tamperedReveal(input.reveal) : input.reveal
  const swapTx = input.id.startsWith('r-') && reveal ? (reveal.message as RaceRevealMessage).swapTx : null
  let swap: SwapObservation | null = null
  let swapNote: SwapNote = null
  let swapMined = false
  if (swapTx) {
    if (!opts.swapOf) swapNote = opts.missing ?? 'rpc_missing'
    else
      try {
        const read = await opts.swapOf(swapTx)
        swap = read.observation
        swapMined = read.mined
      } catch {
        swapNote = 'rpc_error'
      }
  }
  const report = await verifyRound({ ...input, reveal, swap })
  return { report, swapNote, swapMined }
}
