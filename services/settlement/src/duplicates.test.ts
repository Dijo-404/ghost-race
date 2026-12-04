import { describe, expect, it, vi } from 'vitest'
import type { MirrorMessage } from '@ghost/protocol/mirror'
import type { PicksRow } from '@ghost/store'
import type { GhostClient } from './ghostclient.js'
import { createFakeHcs } from './hcs.js'
import { createLogger } from './log.js'
import { createDuplicates, type DuplicateStore } from './jobs/duplicates.js'

const ROUND = 'r-2026-12-05T10:05Z'
const GHOST = '0.0.9'
const config = { TOPIC_COMMITS: '0.0.100', TOPIC_ROUNDS: '0.0.200', ENTRY_FEE_TINYBAR: '50000000' }
const POLL_MS = 15_000

function commit(sequence: number, over: Record<string, unknown> = {}): MirrorMessage {
  const body = { v: 1, type: 'commit', game: 'race', id: ROUND, ghost: GHOST, commitment: 'aa', opensAt: 'x', closesAt: 'y', ...over }
  return { sequence, consensusTimestamp: '1764929100.000000000', topicId: config.TOPIC_COMMITS, body }
}

function pick(over: Partial<PicksRow> = {}): PicksRow {
  return {
    id: 'p1',
    round_id: ROUND,
    player_account: '0.0.123',
    choice: 'UP',
    payment_tx: '0.0.123@1764929000.000000001',
    paid_at: null,
    hcs_ts: null,
    created_at: new Date('2026-12-05T10:05:05Z'),
    hcs_seq: '3',
    outcome: null,
    refund_tx: null,
    ledger_seq: null,
    ...over,
  }
}

function harness(opts: { commits?: MirrorMessage[]; rounds?: MirrorMessage[]; picks?: PicksRow[]; scored?: boolean } = {}) {
  let now = new Date('2026-12-05T10:06:00Z')
  const commits = [...(opts.commits ?? [])]
  const rounds = [...(opts.rounds ?? [])]
  const kv = new Map<string, unknown>(opts.scored ? [[`scored:${ROUND}`, true]] : [])
  const down = new Set<string>()
  const guard = (key: string) => {
    if (down.has(key)) throw new Error(`kv down: ${key}`)
  }
  const picks = new Map<string, PicksRow[]>([[ROUND, opts.picks ?? [pick()]]])
  const hcs = createFakeHcs({ clock: () => now.getTime() })
  const refund = vi.fn<GhostClient['refund']>(async () => ({ tx: `refund-${Math.random().toString(36).slice(2, 8)}` }))
  const warn = vi.fn()
  const logs: string[] = []
  const log = createLogger((line) => {
    logs.push(line)
    warn(line)
  })
  const store: DuplicateStore = {
    getKv: async <T>(key: string) => {
      guard(key)
      return kv.has(key) ? (kv.get(key) as T) : null
    },
    setKv: async (key, value) => {
      guard(key)
      kv.set(key, value)
    },
    picks: async (roundId) => picks.get(roundId) ?? [],
    setOutcome: async (pickId, outcome, refundTx) => {
      for (const list of picks.values()) {
        const row = list.find((p) => p.id === pickId)
        if (row) Object.assign(row, { outcome, refund_tx: refundTx })
      }
    },
  }
  const mirror = vi.fn(async (topicId: string, after: number) => {
    const source = topicId === config.TOPIC_COMMITS ? commits : rounds
    return source.filter((m) => m.sequence > after)
  })
  const engine = createDuplicates({
    store,
    hcs,
    ghost: { refund } as unknown as Pick<GhostClient, 'refund'>,
    mirror,
    config,
    clock: () => now,
    log,
  })
  return {
    engine,
    hcs,
    kv,
    picks,
    refund,
    logs,
    warn,
    commits,
    rounds,
    down,
    poll: async () => {
      try {
        await engine.tick()
      } finally {
        now = new Date(now.getTime() + POLL_MS)
      }
    },
    voids: () => hcs.messages('rounds').filter((m) => m.type === 'result' && 'status' in m && m.status === 'void'),
  }
}

// Settlement stops watching a round once the entry window and its hand-off grace have passed (about 4 polls here).
const SETTLED_POLLS = 5

describe('duplicate commit detector', () => {
  it('publishes nothing for a single commit', async () => {
    const h = harness({ commits: [commit(1)] })
    await h.poll()
    expect(h.voids()).toHaveLength(0)
    expect(h.refund).not.toHaveBeenCalled()
  })

  it('voids the round once for two identical commits', async () => {
    const h = harness({ commits: [commit(1), commit(2)] })
    await h.poll()
    expect(h.voids()).toEqual([{ v: 1, type: 'result', id: ROUND, status: 'void', reason: 'duplicate_commit' }])
  })

  it('voids the round once for two different commitments to one ID', async () => {
    const h = harness({ commits: [commit(1, { commitment: 'aa' }), commit(2, { commitment: 'bb' })] })
    await h.poll()
    expect(h.voids()).toHaveLength(1)
  })

  it('does not void for the same ghost with different IDs', async () => {
    const h = harness({ commits: [commit(1), commit(2, { id: 'r-2026-12-05T10:10Z' })] })
    await h.poll()
    expect(h.voids()).toHaveLength(0)
  })

  it('does not void a fortune commit pair', async () => {
    const h = harness({ commits: [commit(1, { game: 'fortune', id: 'f-abc' }), commit(2, { game: 'fortune', id: 'f-abc' })] })
    await h.poll()
    expect(h.voids()).toHaveLength(0)
  })

  it('records one result after three polls that see the duplicate', async () => {
    const h = harness({ commits: [commit(1), commit(2)] })
    await h.poll()
    await h.poll()
    await h.poll()
    expect(h.voids()).toHaveLength(1)
  })

  it('counts a replayed commit message once', async () => {
    const h = harness({ commits: [commit(1)] })
    await h.poll()
    h.commits.push(commit(1))
    h.kv.delete('duplicates-cursor')
    await h.poll()
    expect(h.voids()).toHaveLength(0)
  })

  it('retries the void after a failed publish without a second result', async () => {
    const h = harness({ commits: [commit(1), commit(2)] })
    h.hcs.failNext(1)
    await h.poll()
    expect(h.voids()).toHaveLength(0)
    await h.poll()
    expect(h.voids()).toHaveLength(1)
  })

  it('restart with pending state publishes nothing when the void already exists on the rounds topic', async () => {
    const existing: MirrorMessage = {
      sequence: 9,
      consensusTimestamp: '1764929200.000000000',
      topicId: config.TOPIC_ROUNDS,
      body: { v: 1, type: 'result', id: ROUND, status: 'void', reason: 'duplicate_commit' },
    }
    const h = harness({ commits: [commit(1), commit(2)], rounds: [existing] })
    h.kv.set(`void-sent:${ROUND}`, { status: 'pending' })
    h.kv.set('void-pending', [ROUND])
    await h.poll()
    expect(h.voids()).toHaveLength(0)
    expect(h.kv.get(`void-sent:${ROUND}`)).toEqual({ status: 'sent', sequence: 9 })
  })

  it('refunds each non-late pick once with void_round and stores its refund tx', async () => {
    const picks = [
      pick({ id: 'p1', player_account: '0.0.1', payment_tx: '0.0.1@1764929000.000000001' }),
      pick({ id: 'p2', player_account: '0.0.2', payment_tx: '0.0.2@1764929000.000000002', outcome: 'late' }),
      pick({ id: 'p3', player_account: '0.0.3', payment_tx: 'free-abc' }),
    ]
    const h = harness({ commits: [commit(1), commit(2)], picks })
    await h.poll()
    await h.poll()
    expect(h.refund).toHaveBeenCalledTimes(1)
    expect(h.refund).toHaveBeenCalledWith({ roundId: ROUND, account: '0.0.1', amountTinybar: '50000000', reason: 'void_round' })
    expect(h.picks.get(ROUND)?.find((p) => p.id === 'p1')?.refund_tx).toMatch(/^refund-/)
  })

  it('publishes nothing and logs when the round is already scored', async () => {
    const h = harness({ commits: [commit(1), commit(2)], scored: true })
    await h.poll()
    expect(h.voids()).toHaveLength(0)
    expect(h.refund).not.toHaveBeenCalled()
    expect(h.logs.some((line) => line.includes('duplicate_after_result'))).toBe(true)
  })

  it('refunds a pick that enters after the void is sent, and only once', async () => {
    const h = harness({ commits: [commit(1), commit(2)], picks: [] })
    await h.poll()
    expect(h.voids()).toHaveLength(1)
    h.picks.get(ROUND)!.push(pick({ id: 'late-entry', player_account: '0.0.9', payment_tx: '0.0.9@1764929000.000000009' }))
    for (let i = 0; i < SETTLED_POLLS; i++) await h.poll()
    expect(h.refund).toHaveBeenCalledTimes(1)
    expect(h.refund).toHaveBeenCalledWith({ roundId: ROUND, account: '0.0.9', amountTinybar: '50000000', reason: 'void_round' })
    expect(h.voids()).toHaveLength(1)
  })

  it('keeps a pick without a pick message pending until it is published, then refunds it', async () => {
    const h = harness({ commits: [commit(1), commit(2)], picks: [pick({ hcs_seq: null })] })
    await h.poll()
    await h.poll()
    expect(h.refund).not.toHaveBeenCalled()
    expect(h.kv.get('void-pending')).toEqual([ROUND])
    h.picks.get(ROUND)![0]!.hcs_seq = '7'
    for (let i = 0; i < SETTLED_POLLS; i++) await h.poll()
    expect(h.refund).toHaveBeenCalledTimes(1)
    expect(h.kv.get('void-pending')).toEqual([])
  })

  it('never refunds a pick rejected before its pick message, and lets the round settle', async () => {
    const h = harness({ commits: [commit(1), commit(2)], picks: [pick({ hcs_seq: null })] })
    h.kv.set('pick-rejected:p1', { reason: 'bad_amount' })
    for (let i = 0; i < SETTLED_POLLS; i++) await h.poll()
    expect(h.refund).not.toHaveBeenCalled()
    expect(h.kv.get('void-pending')).toEqual([])
    expect(h.voids()).toHaveLength(1)
  })

  it('never refunds a free pick', async () => {
    const h = harness({ commits: [commit(1), commit(2)], picks: [pick({ payment_tx: 'free-abc' })] })
    for (let i = 0; i < SETTLED_POLLS; i++) await h.poll()
    expect(h.refund).not.toHaveBeenCalled()
  })

  it('does not write scored before the entry window has passed', async () => {
    const h = harness({ commits: [commit(1), commit(2)] })
    await h.poll()
    expect(h.kv.get(`scored:${ROUND}`)).toBeUndefined()
    for (let i = 0; i < SETTLED_POLLS; i++) await h.poll()
    expect(h.kv.get(`scored:${ROUND}`)).toBe(true)
    expect(h.voids()).toHaveLength(1)
  })

  it('does not void for a commit whose ID is not a valid round', async () => {
    const h = harness({ commits: [commit(1, { id: 'r-garbage' }), commit(2, { id: 'r-garbage' })] })
    await h.poll()
    expect(h.voids()).toHaveLength(0)
    expect(h.logs.some((line) => line.includes('void round failed'))).toBe(false)
  })

  it('still voids after a crash on the first tick that left the pending list unread', async () => {
    const h = harness({ commits: [commit(1), commit(2)] })
    h.down.add('void-pending')
    await expect(h.poll()).rejects.toThrow('kv down')
    h.down.clear()
    for (let i = 0; i < 3; i++) await h.poll()
    expect(h.voids()).toHaveLength(1)
  })

  it('keeps the round when the refund call fails, and refunds on the next poll', async () => {
    const h = harness({ commits: [commit(1), commit(2)] })
    h.refund.mockRejectedValueOnce(new Error('ghost unreachable'))
    await h.poll()
    expect(h.voids()).toHaveLength(1)
    expect(h.kv.get('void-pending')).toEqual([ROUND])
    for (let i = 0; i < SETTLED_POLLS; i++) await h.poll()
    expect(h.refund).toHaveBeenCalledTimes(2)
    expect(h.voids()).toHaveLength(1)
  })

  it('writes scored after the close even when every refund keeps failing', async () => {
    const h = harness({ commits: [commit(1), commit(2)] })
    h.refund.mockRejectedValue(new Error('ghost down'))
    for (let i = 0; i < 25; i++) await h.poll()
    expect(h.kv.get(`scored:${ROUND}`)).toBe(true)
    expect(h.voids()).toHaveLength(1)
    expect(h.kv.get('void-pending')).toEqual([ROUND])
  })

  it('refunds the other picks when one pick refund fails', async () => {
    const picks = [
      pick({ id: 'p1', player_account: '0.0.1', payment_tx: '0.0.1@1764929000.000000001' }),
      pick({ id: 'p2', player_account: '0.0.2', payment_tx: '0.0.2@1764929000.000000002' }),
    ]
    const h = harness({ commits: [commit(1), commit(2)], picks })
    h.refund.mockImplementation(async ({ account }) => {
      if (account === '0.0.1') throw new Error('ghost refused')
      return { tx: 'refund-ok' }
    })
    await h.poll()
    expect(h.refund).toHaveBeenCalledWith(expect.objectContaining({ account: '0.0.2' }))
    const [first, second] = h.picks.get(ROUND)!
    expect(first!.refund_tx).toBeNull()
    expect(second!.refund_tx).toBe('refund-ok')
    expect(h.kv.get('void-pending')).toEqual([ROUND])
  })

  it('publishes a void settle with the refund tx and marks the pick void', async () => {
    const h = harness({ commits: [commit(1), commit(2)] })
    await h.poll()
    expect(h.hcs.messages('rounds')).toContainEqual({
      v: 1,
      type: 'settle',
      id: ROUND,
      player: '0.0.123',
      outcome: 'void',
      refundTx: expect.stringMatching(/^refund-/),
    })
    expect(h.picks.get(ROUND)![0]).toMatchObject({ outcome: 'void', refund_tx: expect.stringMatching(/^refund-/) })
  })
})
