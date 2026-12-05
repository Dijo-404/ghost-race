export default function LedgerLoading() {
  return (
    <section className="space-y-6" aria-busy="true" aria-label="Loading ledger">
      <h1 className="text-2xl font-semibold tracking-tight">Ledger</h1>
      <div className="h-40 animate-pulse rounded-md border border-line bg-panel" />
      <div className="h-24 animate-pulse rounded-md border border-line bg-panel" />
      <div className="h-24 animate-pulse rounded-md border border-line bg-panel" />
    </section>
  )
}
