type Props = { label: string; value: string | null; n: number }

export function MetricRow({ label, value, n }: Props) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line py-2">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-right">
        <span className="font-mono text-paper">{value ?? 'No data yet'}</span>
        <span className="ml-2 text-xs text-muted">{`n = ${n} rounds`}</span>
      </dd>
    </div>
  )
}
