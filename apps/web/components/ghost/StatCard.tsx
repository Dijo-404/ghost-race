type Props = { label: string; value: string | null; n: number }

export function StatCard({ label, value, n }: Props) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-5">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="flex flex-col gap-1">
        <span className="font-mono text-2xl text-paper lg:text-3xl">{value ?? 'No data yet'}</span>
        <span className="font-mono text-xs text-muted">{`n = ${n} rounds`}</span>
      </dd>
    </div>
  )
}
