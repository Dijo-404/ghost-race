// ENS reads on Sepolia for the ghost's name (records listed in docs/spec.md, ENSv2 section).
import { createPublicClient, http } from 'viem'
import { normalize } from 'viem/ens'
import { sepolia } from 'viem/chains'
import { env } from './env'

export type GhostTopics = {
  commits: string
  rounds: string
  ledger: string
}

export type GhostRecord = {
  w: number
  l: number
  t: number
  n: number
  brier: number | null
  fortuneHit: string
  updated?: string
}

export type GhostIdentity = {
  name: string
  source: 'ens' | 'env'
  error: string | null
  address: string | null
  accountId: string | null
  topics: GhostTopics | null
  endpoints: { x402: string | null }
  context: string | null
  record: GhostRecord | null
}

// Keys change here only: the exact ENSIP-25/26 names were still open at the ENSv2 workshop.
const KEYS = {
  account: 'hedera.account',
  topics: 'hedera.topics',
  context: 'agent-context',
  x402: 'agent-endpoint[x402]',
  record: 'ghostrace.record',
} as const

const HEDERA_ID = /^0\.0\.\d+$/
const FORTUNE_HIT = /^(\d+)\/(\d+)$/
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/

// Short TTL: the ghost record is rewritten after every round, so a long-lived cache would freeze it.
const CACHE_TTL_MS = 60_000
const cache = new Map<string, { identity: GhostIdentity; at: number }>()

function client() {
  return createPublicClient({ chain: sepolia, transport: http(env.sepoliaRpcUrl) })
}

export async function resolveAddress(name: string): Promise<string | null> {
  return (await client().getEnsAddress({ name: normalize(name) })) ?? null
}

export async function getTextRecord(name: string, key: string): Promise<string | null> {
  return (await client().getEnsText({ name: normalize(name), key })) ?? null
}

export async function getGhostTopics(name: string): Promise<GhostTopics> {
  const topics = parseTopics(await getTextRecord(name, KEYS.topics))
  if (!topics) throw new Error(`${name} has no valid ${KEYS.topics} record`)
  return topics
}

export async function resolveGhostIdentity(name: string): Promise<GhostIdentity> {
  const hit = cache.get(name)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.identity
  const identity = await lookup(name)
  if (identity.source === 'ens') cache.set(name, { identity, at: Date.now() })
  else cache.delete(name)
  return identity
}

async function lookup(name: string): Promise<GhostIdentity> {
  const fallback = (error: string): GhostIdentity => ({
    name: name || env.ensName,
    source: 'env',
    error,
    address: null,
    accountId: null,
    topics: null,
    endpoints: { x402: null },
    context: null,
    record: null,
  })
  if (!name) return fallback('No ENS name set; ENS not resolved')
  if (!env.sepoliaRpcUrl) return fallback('Sepolia RPC not set; ENS not resolved')

  try {
    const [address, account, topics, context, x402, record] = await Promise.all([
      resolveAddress(name),
      getTextRecord(name, KEYS.account),
      getTextRecord(name, KEYS.topics),
      getTextRecord(name, KEYS.context),
      getTextRecord(name, KEYS.x402),
      getTextRecord(name, KEYS.record),
    ])
    return {
      name,
      source: 'ens',
      error: null,
      address,
      accountId: isHederaId(account) ? account : null,
      topics: parseTopics(topics),
      endpoints: { x402: parseEndpoint(x402) },
      context: context || null,
      record: parseRecord(record),
    }
  } catch {
    return fallback('ENS lookup failed; check the Sepolia RPC and the ENS name')
  }
}

function parseJson(raw: string | null): unknown {
  if (raw === null) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isHederaId(v: unknown): v is string {
  return typeof v === 'string' && HEDERA_ID.test(v)
}

function isCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0
}

function isBrier(v: unknown): v is number | null {
  return v === null || (typeof v === 'number' && v >= 0 && v <= 1)
}

function isIsoTime(v: string): boolean {
  return ISO_TIME.test(v) && !Number.isNaN(Date.parse(v))
}

export function fortuneParts(hit: string): { hit: number; n: number } | null {
  const m = FORTUNE_HIT.exec(hit)
  return m ? { hit: Number(m[1]), n: Number(m[2]) } : null
}

// The one set of record rules: the profile applies it to ENS and API records alike.
export function validRecord(r: GhostRecord): boolean {
  const fortune = fortuneParts(r.fortuneHit)
  return (
    isCount(r.w) && isCount(r.l) && isCount(r.t) && isCount(r.n) &&
    r.n === r.w + r.l + r.t &&
    isBrier(r.brier) &&
    fortune !== null && fortune.hit <= fortune.n &&
    (r.updated === undefined || isIsoTime(r.updated))
  )
}

function parseTopics(raw: string | null): GhostTopics | null {
  const v = parseJson(raw)
  if (!isObject(v)) return null
  const { commits, rounds, ledger } = v
  if (!isHederaId(commits) || !isHederaId(rounds) || !isHederaId(ledger)) return null
  return { commits, rounds, ledger }
}

function parseRecord(raw: string | null): GhostRecord | null {
  const v = parseJson(raw)
  if (!isObject(v)) return null
  const { w, l, t, n, brier, fortuneHit, updated } = v
  if (!isCount(w) || !isCount(l) || !isCount(t) || !isCount(n)) return null
  if (!isBrier(brier) || typeof fortuneHit !== 'string') return null
  if (updated !== undefined && typeof updated !== 'string') return null
  const record: GhostRecord = { w, l, t, n, brier, fortuneHit, updated }
  return validRecord(record) ? record : null
}

function parseEndpoint(raw: string | null): string | null {
  if (!raw) return null
  try {
    const { protocol } = new URL(raw)
    return protocol === 'https:' || protocol === 'http:' ? raw : null
  } catch {
    return null
  }
}
