'use client'

import { useEffect, useState } from 'react'
import { emptyLanding, loadLanding, type LandingData } from '../../lib/landing'
import { LandingView } from './LandingView'

const defaultLoad = () => loadLanding()

export function LandingPage({ load = defaultLoad }: { load?: () => Promise<LandingData> }) {
  const [data, setData] = useState<LandingData | null>(null)
  const [tick, setTick] = useState<number | null>(null)

  useEffect(() => {
    let alive = true
    const keep = (next: LandingData) => alive && setData(next)
    load().then(keep, () => keep(emptyLanding))
    return () => {
      alive = false
    }
  }, [load])

  useEffect(() => {
    const timer = setInterval(() => setTick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  const nowMs = tick === null ? null : tick + (data?.serverOffsetMs ?? 0)
  return <LandingView data={data} nowMs={nowMs} />
}
