import type { LedgerEntry } from '../../lib/api.types'

const TINYBAR_PER_HBAR = 100_000_000n
const TINYBAR = /^-?\d+$/
const WEI = /^\d+$/
const CONSENSUS = /^(\d+)(?:\.(\d{1,9}))?$/

export function formatHbar(tinybar: string): string {
  if (!TINYBAR.test(tinybar)) throw new RangeError(`Not a tinybar amount: ${tinybar}`)
  const negative = tinybar.startsWith('-')
  const abs = BigInt(negative ? tinybar.slice(1) : tinybar)
  const whole = abs / TINYBAR_PER_HBAR
  const frac = (abs % TINYBAR_PER_HBAR).toString().padStart(8, '0').replace(/0+$/, '')
  const sign = negative && abs !== 0n ? '-' : ''
  return `${sign}${whole}${frac ? `.${frac}` : ''}`
}

export function formatWei(wei: string): string {
  if (!WEI.test(wei)) throw new RangeError(`Not a wei amount: ${wei}`)
  return `${wei} wei`
}

export function consensusToDate(ts: string): Date {
  const m = CONSENSUS.exec(ts)
  if (!m) throw new RangeError(`Not a consensus timestamp: ${ts}`)
  const millis = Math.floor(Number((m[2] ?? '').padEnd(9, '0')) / 1_000_000)
  return new Date(Number(m[1]) * 1000 + millis)
}

export function listedRevenue(entries: LedgerEntry[]): bigint {
  return entries
    .filter((e) => e.kind === 'revenue' && !e.isTeam && e.unit === 'tinybar')
    .reduce((sum, e) => sum + BigInt(e.amountTinybar), 0n)
}
