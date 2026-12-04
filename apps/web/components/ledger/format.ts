import type { Ledger, LedgerEntry } from '../../lib/api.types'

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
  const date = new Date(Number(m[1]) * 1000 + millis)
  if (Number.isNaN(date.getTime())) throw new RangeError(`Consensus timestamp out of range: ${ts}`)
  return date
}

export function listedRevenue(entries: LedgerEntry[]): bigint {
  return entries
    .filter((e) => e.kind === 'revenue' && !e.isTeam && e.unit === 'tinybar')
    .reduce((sum, e) => sum + BigInt(e.amountTinybar), 0n)
}

// Names the first entry or total the page cannot show, so one bad row never breaks the whole render.
export function ledgerProblem(ledger: Ledger): string | null {
  const check = (label: string, fn: () => void): string | null => {
    try {
      fn()
      return null
    } catch (err) {
      return `${label}: ${(err as Error).message}`
    }
  }
  for (const e of ledger.entries) {
    const bad = check(`entry ${e.sequence}`, () => {
      consensusToDate(e.consensusTimestamp)
      if (e.unit === 'wei') formatWei(e.amountTinybar)
      else formatHbar(e.amountTinybar)
    })
    if (bad) return bad
  }
  const { totals } = ledger
  return check('totals', () => {
    formatHbar(totals.revenueTinybar)
    formatHbar(totals.costTinybar)
    formatHbar(totals.netTinybar)
    formatWei(totals.gasCostWei)
  })
}
