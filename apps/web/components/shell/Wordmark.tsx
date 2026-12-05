import Link from 'next/link'

export function Wordmark() {
  return (
    <Link href="/" className="inline-flex min-h-11 items-center rounded-sm text-[15px] md:min-h-0 font-semibold tracking-tight text-paper">
      ghost<span className="text-primary">/</span>race
    </Link>
  )
}
