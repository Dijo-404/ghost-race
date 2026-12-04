'use client'

import { useEffect, useState } from 'react'
import { countdown } from './copy'

export function Countdown({ deadline }: { deadline: string }) {
  const [nowMs, setNowMs] = useState<number | null>(null)

  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])

  return <>{nowMs === null ? '--:--' : countdown(Date.parse(deadline) - nowMs)}</>
}
