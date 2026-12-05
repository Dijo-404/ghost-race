import Link from 'next/link'

export function Wordmark() {
  return (
    <Link href="/" className="rounded-sm text-[15px] font-semibold tracking-tight text-paper">
      ghost<span className="text-primary">/</span>race
    </Link>
  )
}
