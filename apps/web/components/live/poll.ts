import { getCurrentRound, getPrices, getRound } from '../../lib/api'
import { failure, readRace, type Failure, type LiveView } from './race'

export const POLL_MS = 3000

type Deps = {
  getCurrentRound: typeof getCurrentRound
  getRound: typeof getRound
  getPrices: typeof getPrices
  account: () => string | null
  now: () => number
}

export type PollSink = {
  view: (view: LiveView) => void
  error: (error: Failure | null) => void
  clock: (offsetMs: number) => void
  route: (path: string) => void
}

export function startRacePoll(deps: Deps, sink: PollSink, every = POLL_MS): () => void {
  let stopped = false
  let id: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  async function tick() {
    try {
      if (id === null) {
        const cur = await deps.getCurrentRound()
        if (stopped) return
        id = cur.id
        sink.clock(Date.parse(cur.serverTime) - deps.now())
      }
      const step = await readRace(id, deps.account(), deps)
      if (stopped) return
      if (step.kind === 'reveal') return sink.route(`/reveal/${id}`)
      sink.view(step.view)
      sink.error(step.error)
      if (step.view.round.state === 'sealed') id = null
    } catch (err) {
      if (stopped) return
      sink.error(failure(err, 'Could not load the race.'))
    }
    timer = setTimeout(tick, every)
  }

  tick()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
