import { getGhostStats } from '@/lib/api'
import { env } from '@/lib/env'
import { GhostProfile } from '@/components/ghost/GhostProfile'
import { resolveGhostIdentity } from '@/lib/ens'

export const metadata = { title: 'Ghost' }

export const dynamic = 'force-dynamic'

export default async function GhostPage() {
  const [identity, stats] = await Promise.all([
    resolveGhostIdentity(env.ensName),
    getGhostStats().catch(() => null),
  ])
  return <GhostProfile name={env.ensName} identity={identity} stats={stats} />
}
