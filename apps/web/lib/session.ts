// The wallet is the account; this only remembers which wallets have reached the dashboard before.
export const SEEN_KEY = 'ghostrace.seen'

type Store = Pick<Storage, 'getItem' | 'setItem'>

function browserStore(): Store | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function readSeen(store: Store | null): string[] {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(SEEN_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

export function isReturning(accountId: string, store: Store | null = browserStore()): boolean {
  return readSeen(store).includes(accountId)
}

export function markSeen(accountId: string, store: Store | null = browserStore()): void {
  const seen = readSeen(store)
  if (seen.includes(accountId)) return
  try {
    store?.setItem(SEEN_KEY, JSON.stringify([...seen, accountId]))
  } catch {
    // Storage full or blocked: the wallet is treated as new next time, which only shows setup again.
  }
}

export function destinationAfterConnect(accountId: string, store: Store | null = browserStore()): '/app' | '/onboarding' {
  return isReturning(accountId, store) ? '/app' : '/onboarding'
}
