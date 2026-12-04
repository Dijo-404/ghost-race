import type { LedgerMessage, LedgerSource } from '@ghost/protocol/types'
import type { HcsPublisher, HcsReceipt } from './hcs.js'

type Entry = Omit<LedgerMessage, 'v' | 'type'>

const DIGITS = /^\d+$/

async function write(hcs: HcsPublisher, entry: Entry): Promise<HcsReceipt> {
  if (!DIGITS.test(entry.amount)) throw new TypeError(`ledger amount must be digits, got ${entry.amount}`)
  return hcs.publish('ledger', { v: 1, type: 'ledger', ...entry })
}

function revenue(
  source: Extract<LedgerSource, 'entry' | 'fortune'>,
  hcs: HcsPublisher,
  args: { amountTinybar: string; payer: string; tx: string; ref: string },
): Promise<HcsReceipt> {
  return write(hcs, {
    kind: 'revenue',
    source,
    amount: args.amountTinybar,
    unit: 'tinybar',
    payer: args.payer,
    tx: args.tx,
    ref: args.ref,
  })
}

export function recordEntryRevenue(
  hcs: HcsPublisher,
  args: { amountTinybar: string; payer: string; tx: string; ref: string },
): Promise<HcsReceipt> {
  return revenue('entry', hcs, args)
}

export function recordFortuneRevenue(
  hcs: HcsPublisher,
  args: { amountTinybar: string; payer: string; tx: string; ref: string },
): Promise<HcsReceipt> {
  return revenue('fortune', hcs, args)
}

export function recordGas(
  hcs: HcsPublisher,
  args: { amountWei: string; tx: string; ref: string },
): Promise<HcsReceipt> {
  return write(hcs, { kind: 'cost', source: 'gas', amount: args.amountWei, unit: 'wei', tx: args.tx, ref: args.ref })
}

export function recordVeto(hcs: HcsPublisher, args: { amountTinybar: string; ref: string }): Promise<HcsReceipt> {
  return write(hcs, {
    kind: 'veto',
    source: 'guardrail',
    amount: args.amountTinybar,
    unit: 'tinybar',
    ref: args.ref,
  })
}
