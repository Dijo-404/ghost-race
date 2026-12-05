'use client'

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { env } from '../../lib/env'
import { buildTimeline, priceLine, visibleCount, type PriceLine, type ReplayInput } from './timeline'

const BUTTON = 'min-h-11 rounded-md border border-line px-4 text-sm font-semibold text-paper disabled:text-muted'
const SPEEDS = [1, 4] as const

function subscribeMotion(onChange: () => void) {
  const query = window.matchMedia('(prefers-reduced-motion: reduce)')
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

const prefersReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const SOURCE = env.useMock
  ? 'Mock data, not read from HCS. Not live.'
  : 'Replay of the finished round, built from its HCS messages on the Mirror Node. Not live.'

export function Replay({ input }: { input: ReplayInput }) {
  const events = useMemo(() => buildTimeline(input), [input])
  const line = useMemo(() => priceLine(input), [input])
  const start = events[0]?.atMs ?? 0
  const duration = (events.at(-1)?.atMs ?? start) - start
  const [elapsed, setElapsed] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1)
  const reduced = useSyncExternalStore(subscribeMotion, prefersReduced, () => false)
  const frame = useRef<number>(0)

  const shownElapsed = reduced ? duration : elapsed
  const finished = shownElapsed >= duration
  const running = playing && !finished

  useEffect(() => {
    if (!running) return
    let last = performance.now()
    const tick = (now: number) => {
      const step = (now - last) * speed
      last = now
      setElapsed((e) => Math.min(duration, e + step))
      frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame.current)
  }, [running, speed, duration])

  const now = start + shownElapsed
  const shown = visibleCount(events, now)

  function togglePlay() {
    if (reduced) {
      setElapsed(duration)
      return
    }
    if (running) {
      setPlaying(false)
      return
    }
    if (finished) setElapsed(0)
    setPlaying(true)
  }

  return (
    <section aria-label="Round replay" className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:gap-12">
      <div className="flex min-w-0 flex-col gap-6">
        <p className="text-sm text-muted">{SOURCE}</p>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={BUTTON} onClick={togglePlay}>
            {running ? 'Pause' : 'Play'}
          </button>
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              className={BUTTON}
              aria-pressed={speed === s}
              onClick={() => setSpeed(s)}
            >
              {s}x
            </button>
          ))}
        </div>

        <input
          type="range"
          aria-label="Replay position"
          min={0}
          max={duration}
          step={1}
          value={Math.round(shownElapsed)}
          onChange={(e) => {
            setPlaying(false)
            setElapsed(Number(e.target.value))
          }}
          className="w-full"
        />

        {line ? (
          <RaceLine line={line} now={now} />
        ) : (
          <p className="text-sm text-muted">No price path for this round.</p>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-4 rounded-xl border border-line bg-panel p-5">
        <h2 className="text-lg font-semibold">Timeline</h2>
        <ol className="flex flex-col gap-3">
          {events.map((e, i) => (
            <li key={`${e.kind}-${e.atMs}`} className={`text-sm ${i < shown ? 'text-paper' : 'text-muted'}`}>
              {e.label}
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

function RaceLine({ line, now }: { line: PriceLine; now: number }) {
  // Exact prices stay strings; Number only places the SVG points.
  const from = Number(line.from)
  const to = Number(line.to)
  const span = Math.max(1, line.closeAtMs - line.openAtMs)
  const f = Math.min(1, Math.max(0, (now - line.openAtMs) / span))
  const lo = Math.min(from, to)
  const hi = Math.max(from, to)
  const range = Math.max(hi - lo, 1e-9)
  const y = (p: number) => 90 - ((p - lo) / range) * 80
  const endY = y(from + (to - from) * f)
  return (
    <figure className="flex flex-col gap-2">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Race line" className="h-56 w-full lg:h-96">
        <line x1={0} y1={y(from)} x2={100 * f} y2={endY} stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="text-sm text-muted">{`Open quote ${line.from}, close quote ${line.to}. Line drawn to ${Math.round(f * 100)}% of the round.`}</figcaption>
    </figure>
  )
}
