'use client'

import { useEffect, useState } from 'react'
import type { VerifyInput } from '@ghost/protocol/verify'
import { env } from '../../lib/env'
import { checkRound, type Check } from './check'
import { loadVerifyInput } from './input'
import { buildRows, headerOf, type Row, type RowState } from './model'
import { buildSwapObservation } from './swap'

const STEP_MS = 400
const TICK_MS = 1000

const MARK: Record<RowState, string> = {
  pending: 'border-line',
  ok: 'border-win bg-win',
  fail: 'border-fail bg-fail',
  waiting: 'border-muted',
}

const TEXT: Record<RowState, string> = {
  pending: 'text-muted',
  ok: 'text-win',
  fail: 'text-fail',
  waiting: 'text-muted',
}

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function Checks({ rows, tamper }: { rows: Row[]; tamper: boolean }) {
  const [shown, setShown] = useState(() => (reducedMotion() ? rows.length : 0))
  const [open, setOpen] = useState<number | null>(null)

  useEffect(() => {
    if (shown >= rows.length) return
    const t = setTimeout(() => setShown((s) => s + 1), STEP_MS)
    return () => clearTimeout(t)
  }, [shown, rows.length])

  const settled = shown >= rows.length
  const header = settled ? headerOf(rows) : { tone: 'neutral' as const, text: 'Checking…' }
  const tone = header.tone === 'fail' ? 'text-fail' : header.tone === 'ok' ? 'text-win' : 'text-muted'

  return (
    <>
      <h2 className={`text-lg font-semibold ${tone}`}>{header.text}</h2>
      {tamper && (
        <p className="rounded-md border border-fail px-3 py-2 text-sm text-fail">
          Tampered copy: salt changed. Only this copy is checked; nothing is sent.
        </p>
      )}
      <ol className="flex flex-col gap-2">
        {rows.map((row, i) => {
          const state: RowState = i < shown ? row.state : 'pending'
          const expanded = open === i
          return (
            <li key={row.rule} className="rounded-md border border-line bg-panel p-3">
              <div className="flex items-start gap-3">
                <span aria-hidden className={`mt-1 size-3 shrink-0 rounded-full border-2 ${MARK[state]}`} />
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : i)}
                  className="flex-1 text-left"
                >
                  <span className="block text-sm font-medium text-paper">{row.title}</span>
                  <span className={`block text-sm ${TEXT[state]}`}>
                    {state === 'pending' ? 'Checking…' : row.reason}
                  </span>
                </button>
              </div>
              {state !== 'pending' && row.link && (
                <a
                  href={row.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-6 mt-2 inline-block text-xs text-ghost underline"
                >
                  Open source
                </a>
              )}
              {expanded && state !== 'pending' && (
                <pre className="ml-6 mt-2 overflow-x-auto rounded bg-ink p-2 text-xs text-muted">
                  {JSON.stringify(row.evidence, null, 2)}
                </pre>
              )}
            </li>
          )
        })}
      </ol>
    </>
  )
}

export function VerifyPanel({ id }: { id: string }) {
  const [input, setInput] = useState<VerifyInput | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [tamper, setTamper] = useState(false)
  const [run, setRun] = useState<{ n: number; check: Check } | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let alive = true
    loadVerifyInput(id)
      .then((v) => alive && setInput(v))
      .catch((err: unknown) => alive && setLoadError(err instanceof Error ? err.message : 'Could not load the round.'))
    return () => {
      alive = false
    }
  }, [id])

  useEffect(() => {
    if (!input) return
    let alive = true
    const rpc = env.sepoliaRpcUrl
    const swapOf = rpc ? (hash: string) => buildSwapObservation(hash, input.ghost) : null
    checkRound(input, { tamper, swapOf }).then((check) => {
      if (alive) setRun((prev) => ({ n: (prev?.n ?? 0) + 1, check }))
    })
    return () => {
      alive = false
    }
  }, [input, tamper])

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(t)
  }, [])

  function toggleTamper() {
    setRun(null)
    setTamper((t) => !t)
  }

  if (loadError) return <p className="text-sm text-muted">{loadError}</p>
  if (!input) return <p className="text-sm text-muted">Waiting for Mirror Node.</p>
  if (!run) return <p className="text-sm text-muted">Checking the round.</p>

  return (
    <section className="flex flex-col gap-4">
      <Checks key={run.n} rows={buildRows(input, run.check, now)} tamper={tamper} />
      <p className="text-xs text-muted">Rule 6 is evidence, not scoring: the round still scores.</p>
      <button
        type="button"
        role="switch"
        aria-checked={tamper}
        onClick={toggleTamper}
        className="self-start rounded-md border border-line px-3 py-2 text-sm text-paper"
      >
        Tamper test: {tamper ? 'on' : 'off'}
      </button>
    </section>
  )
}
