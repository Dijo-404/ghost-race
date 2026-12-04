export type Row = {
  id: string
  commit: string
  reveal: string
  rules: string[]
  note: string
  paid: number | null
  result: string
  red: boolean
}

export function renderTable(rows: Row[]): string {
  const head = '| Round | Commit | Reveal | R1 | R2 | R3 | R4 | R5 | Rule 6 | Paid | Result |'
  const lines = rows.map((r) =>
    [r.id, r.commit, r.reveal, ...r.rules, r.note, r.paid ?? '-', r.result].join(' | '),
  )
  return ['', head, '| --- '.repeat(11) + '|', ...lines.map((l) => `| ${l} |`)].join('\n')
}
