// shortcut: stands in for the ref link helper from #37, swap for its import when it lands
const ROUND = /^r-[\w:.-]+$/
const FORTUNE = /^f-[0-9a-f]{8}$/

export function refHref(ref: string): string | null {
  if (ROUND.test(ref)) return `/reveal/${ref}`
  if (FORTUNE.test(ref)) return `/fortune/${ref}`
  return null
}
