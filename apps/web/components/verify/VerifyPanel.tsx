'use client'

import { useEffect, useRef, useState } from 'react'
import { env } from '../../lib/env'
import { Button } from '../ui/Button'
import { PostQuantumProof } from './PostQuantumProof'
import { checkRound, type Check } from './check'
import { loadRound, type Round } from './input'
import { buildRows, headerOf, type Row, type RowState } from './model'
import { swapLookup, type SwapLookup } from './swap'

const STEP_MS = 150
const TICK_MS = 1000
// A swap mined after the page loaded shows up on a later check; the budget keeps an unmined one from polling forever.
const SWAP_RECHECK_MS = 15_000
const SWAP_RECHECKS = 8

type Run = { key: number; round: Round; tamper: boolean; check: Check }

const MARK: Record<RowState, string> = {
  pending: 'border-edge-strong',
  ok: 'border-win bg-win',
  fail: 'border-fail bg-fail',
  waiting: 'border-muted',
  unchecked: 'border-muted',
}

const TEXT: Record<RowState, string> = {
  pending: 'text-muted',
  ok: 'text-win',
  fail: 'text-fail',
  waiting: 'text-muted',
  unchecked: 'text-muted',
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
  const edge = header.tone === 'fail' ? 'border-fail' : header.tone === 'ok' ? 'border-win' : 'border-edge-strong'

  return (
    <>
      <h2 className={`w-fit rounded-md border px-3 py-1.5 text-headline font-semibold ${tone} ${edge}`}>{header.text}</h2>
      {tamper && (
        <p className="rounded-xl border border-fail px-4 py-3 text-sm text-fail">
          Tampered copy: salt changed. Only this copy is checked; nothing is sent.
        </p>
      )}
      <ol className="grid gap-3 md:grid-cols-2">
        {rows.map((row, i) => {
          const state: RowState = i < shown ? row.state : 'pending'
          const expanded = open === i
          return (
            <li key={row.rule} className={`rounded-xl border border-edge bg-surface-1 p-4 ${expanded ? 'md:col-span-2' : ''}`}>
              <div className="flex items-start gap-3">
                <span aria-hidden className={`mt-1 size-3 shrink-0 rounded-full border-2 ${MARK[state]}`} />
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : i)}
                  className="min-h-11 flex-1 rounded-md text-left transition-colors hover:bg-surface-2"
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
                  className="ml-6 mt-2 inline-flex min-h-11 items-center text-xs text-ghost underline underline-offset-4 transition-colors hover:text-paper md:min-h-0"
                >
                  Open source
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              )}
              {expanded && state !== 'pending' && (
                <pre className="ml-6 mt-2 max-h-96 overflow-auto rounded-lg bg-ink p-3 font-mono text-xs text-muted">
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
  const [round, setRound] = useState<Round | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [tamper, setTamper] = useState(false)
  const [swap, setSwap] = useState<{ round: Round; lookup: SwapLookup } | null>(null)
  const [run, setRun] = useState<Run | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [lookupTry, setLookupTry] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const budget = useRef(SWAP_RECHECKS)
  const rule6 = run?.check.report.rules.find((r) => r.rule === 'swap_matches_plan')
  // A mined receipt, reverted or not, is final; a transient RPC error or a failed ENS lookup keeps polling within the same budget.
  const swapPending =
    !!run &&
    ((!!swap?.lookup.swapOf && rule6?.reason === 'swap_not_found' && !run.check.swapMined) ||
      (rule6?.reason === 'swap_missing' && run.check.swapNote === 'rpc_error'))
  const lookupFailed = swap?.lookup.missing === 'rpc_error'

  useEffect(() => {
    let alive = true
    loadRound(id)
      .then((r) => alive && setRound(r))
      .catch((err: unknown) => alive && setLoadError(err instanceof Error ? err.message : 'Could not load the round.'))
    return () => {
      alive = false
    }
  }, [id])

  useEffect(() => {
    if (!round) return
    let alive = true
    swapLookup(round.input.ghost).then((lookup) => alive && setSwap({ round, lookup }))
    return () => {
      alive = false
    }
  }, [round, lookupTry])

  useEffect(() => {
    // The swap belongs to the round it was looked up for, so the first render after a round change never checks with the old one.
    if (!round || swap?.round !== round) return
    let alive = true
    checkRound(round.input, { tamper, swapOf: swap.lookup.swapOf, missing: swap.lookup.missing }).then((check) => {
      if (!alive) return
      // Only a new round or a tamper toggle remounts the rows; a swap re-check updates them in place.
      setRun((prev) => {
        const same = prev !== null && prev.round === round && prev.tamper === tamper
        return { key: same ? prev.key : (prev?.key ?? 0) + 1, round, tamper, check }
      })
    })
    return () => {
      alive = false
    }
  }, [round, swap, tamper, attempt])

  // The budget belongs to the round: a tamper toggle or a lookup retry never refills it.
  useEffect(() => {
    budget.current = SWAP_RECHECKS
  }, [round])

  useEffect(() => {
    if (!swapPending || budget.current <= 0) return
    const t = setInterval(() => {
      budget.current--
      setAttempt((a) => a + 1)
      if (lookupFailed) setLookupTry((a) => a + 1)
      if (budget.current <= 0) clearInterval(t)
    }, SWAP_RECHECK_MS)
    return () => clearInterval(t)
  }, [swapPending, lookupFailed])

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(t)
  }, [])

  function toggleTamper() {
    setTamper((t) => !t)
  }

  if (loadError) return <p className="text-sm text-muted">{loadError}</p>
  if (!round) return <p className="text-sm text-muted">Waiting for Mirror Node.</p>
  if (!run) return <p className="text-sm text-muted">Checking the round.</p>
  // A run from before a round or tamper change is never shown under the new state.
  const shown = run.round === round && run.tamper === tamper ? run : null

  return (
    <section className="flex flex-col gap-6">
      {shown ? (
        <Checks key={shown.key} rows={buildRows(shown.round.input, shown.check, now)} tamper={shown.tamper} />
      ) : (
        <p className="text-sm text-muted">Checking the round.</p>
      )}
      {round.unparsed.length > 0 && (
        <div className="text-sm text-muted">
          <p>
            {round.unparsed.length} Mirror message(s) could not be parsed, so they were not checked:
          </p>
          <ul className="ml-4 list-disc">
            {round.unparsed.map((u) => (
              <li key={`${u.ref.topicId}-${u.ref.sequence}`}>
                <a href={u.ref.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-primary-hover underline underline-offset-4 md:min-h-0">
                  {u.ref.topicId} #{u.ref.sequence}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>{' '}
                {u.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted">Rule 6 is evidence, not scoring: the round still scores.</p>
      {round.input.reveal ? (
        <Button variant="secondary" role="switch" aria-checked={tamper} onClick={toggleTamper} className="self-start">
          Tamper test: {tamper ? 'on' : 'off'}
        </Button>
      ) : (
        <p className="text-sm text-muted">Nothing revealed to tamper with.</p>
      )}
      {env.roundAttestationPublicKey && !env.useMock && round.input.id.startsWith('r-') &&
        round.input.reveal && round.input.result?.message.status === 'ok' && (
          <PostQuantumProof key={round.input.id} input={round.input} tamper={tamper} />
        )}
    </section>
  )
}
