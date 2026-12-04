import type { GhostTopics } from '../../lib/ens'

export type GhostIdentity = {
  source: 'ens' | 'env'
  error: string | null
  record: string | null
  topics: GhostTopics | null
}

// shortcut: stub until #47 adds the real ENS resolver, then delegate to it.
export async function resolveGhostIdentity(_name: string): Promise<GhostIdentity> {
  return { source: 'env', error: 'ENS lookup is not wired yet.', record: null, topics: null }
}
