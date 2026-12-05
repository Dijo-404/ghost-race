'use client'

import { useEffect, useState } from 'react'
import { emptyLanding, loadLanding, type LandingData } from '../../lib/landing'
import { LandingView } from './LandingView'

const defaultLoad = () => loadLanding()
const REFRESH_MS = 30_000

export function LandingPage({ load = defaultLoad }: { load?: () => Promise<LandingData> }) {
  const [data, setData] = useState<LandingData | null>(null)
  const [tick, setTick] = useState<number | null>(null)

  useEffect(() => {
    let alive = true
    const refresh = () => {
      const keep = (next: LandingData) => alive && setData(next)
      load().then(keep, () => keep(emptyLanding))
    }
    refresh()
    const timer = setInterval(refresh, REFRESH_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [load])

  useEffect(() => {
    const timer = setInterval(() => setTick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  const nowMs = tick === null ? null : tick + (data?.serverOffsetMs ?? 0)
  return <LandingView data={data} nowMs={nowMs} />
}
