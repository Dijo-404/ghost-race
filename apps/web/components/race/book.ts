import type { PickView } from './RaceHome'
import { readLocks, recordPick, writeLocks, type PickBook } from './state'

// Module-level so a payment that settles after the page unmounts is still recorded and saved.
let book: PickBook | null = null
const listeners = new Set<() => void>()

export const NO_PICKS: PickBook = {}

export function getBook(): PickBook {
  book ??= readLocks()
  return book
}

export function subscribeBook(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function recordReport(roundId: string, owner: string | null, view: PickView): void {
  book = recordPick(getBook(), roundId, owner, view)
  writeLocks(book, roundId)
  for (const listener of listeners) listener()
}

// Forgets the in-memory book so the next read comes from storage, as after a reload.
export function resetBook(): void {
  book = null
}
