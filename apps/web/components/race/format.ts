export function countdownParts(ms: number): { minutes: number; seconds: number } | null {
  if (!Number.isFinite(ms)) return null
  const total = Math.max(0, Math.ceil(ms / 1000))
  return { minutes: Math.floor(total / 60), seconds: total % 60 }
}

export function hbarFromTinybar(tinybar: string): string {
  if (!/^\d+$/.test(tinybar)) return 'Fee unavailable'
  const value = BigInt(tinybar)
  const whole = value / 100_000_000n
  const frac = (value % 100_000_000n).toString().padStart(8, '0').replace(/0+$/, '')
  return `${whole}${frac ? `.${frac}` : ''} HBAR`
}

// consensusTs is HCS "seconds.nanos"; only the seconds part is needed for an age.
export function sealedAgo(consensusTs: string, serverNowMs: number): string {
  const seconds = Number(consensusTs.split('.')[0])
  if (!Number.isFinite(seconds) || !Number.isFinite(serverNowMs)) return '--:--'
  const age = Math.max(0, Math.floor((serverNowMs - seconds * 1000) / 1000))
  return `${Math.floor(age / 60)}:${String(age % 60).padStart(2, '0')}`
}

export function clockOffset(serverTime: string, deviceNowMs: number): number {
  return Date.parse(serverTime) - deviceNowMs
}
