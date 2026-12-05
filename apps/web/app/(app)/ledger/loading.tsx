import { PageHeader } from '@/components/ui/PageHeader'
import { Skeleton } from '@/components/ui/Skeleton'

export default function LedgerLoading() {
  return (
    <section className="space-y-8" aria-busy="true">
      <PageHeader eyebrow="Ledger" title="Ledger" />
      <Skeleton label="Loading ledger" className="h-40 w-full" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </section>
  )
}
