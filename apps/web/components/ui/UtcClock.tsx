'use client'

import { useEffect, useState } from 'react'
import { cx } from './cx'

function utcText(d: Date): string {
  return d.toISOString().slice(11, 19)
}

// The server renders no time so the first paint never disagrees with the client clock.
export function UtcClock({ className }: { className?: string }) {
  const [now, setNow] = useState<Date | null>(null)

  useEffect(() => {
    const tick = () => setNow(new Date())
    const first = setTimeout(tick, 0)
    const timer = setInterval(tick, 1000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [])

  return (
    <time
      dateTime={now?.toISOString()}
      className={cx('tnum font-mono text-xs text-muted', className)}
    >
      {now ? `${utcText(now)} UTC` : '--:--:-- UTC'}
    </time>
  )
}
