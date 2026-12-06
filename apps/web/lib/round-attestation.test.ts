import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import valid from '@ghost/protocol/fixtures/valid.json'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/round-attestation/[id]/route'
import { inputOf, loadRound, type RawFixture } from '@/components/verify/input'
import { env } from './env'
import { attestationPayload, verifyAttestation } from './round-attestation'

vi.mock('@/components/verify/input', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/verify/input')>()),
  loadRound: vi.fn(),
}))

const seed = new Uint8Array(32).fill(8)
const publicKey = Buffer.from(ml_dsa65.keygen(seed).publicKey).toString('hex')
const input = inputOf(valid as RawFixture)
const request = new Request('https://example.test')
const get = (id = encodeURIComponent(input.id)) => GET(request, { params: Promise.resolve({ id }) })

beforeEach(() => {
  env.roundAttestationPublicKey = publicKey
  vi.stubEnv('GHOST_ROUND_ATTESTATION_SEED', Buffer.from(seed).toString('hex'))
  vi.mocked(loadRound).mockResolvedValue({ input, unparsed: [] })
})

afterEach(() => {
  env.roundAttestationPublicKey = ''
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

describe('round attestation', () => {
  it('signs the scored evidence and rejects a changed salt, round, quote, signature or public key', async () => {
    const response = await get()
    expect(response.status).toBe(200)
    expect(loadRound).toHaveBeenCalledWith(input.id)
    const proof = await response.json() as { algorithm: string; payload: string; publicKey: string; signature: string }
    expect(proof.payload).toBe(attestationPayload(input))
    expect(proof.publicKey).toBe(publicKey)
    expect(verifyAttestation(input, proof, publicKey)).toBe(true)
    expect(verifyAttestation(input, proof, publicKey, true)).toBe(false)
    expect(verifyAttestation({ ...input, id: 'r-2026-12-06T11:55Z' }, proof, publicKey)).toBe(false)
    expect(verifyAttestation({ ...input, quotes: input.quotes.slice(1) }, proof, publicKey)).toBe(false)
    const changed = (proof.signature[0] === '0' ? '1' : '0') + proof.signature.slice(1)
    expect(verifyAttestation(input, { ...proof, signature: changed }, publicKey)).toBe(false)
    const otherKey = Buffer.from(ml_dsa65.keygen(new Uint8Array(32).fill(7)).publicKey).toString('hex')
    expect(verifyAttestation(input, proof, otherKey)).toBe(false)
  })

  it('does not sign evidence with a missing reveal or a score that disagrees with the quotes', async () => {
    vi.mocked(loadRound).mockResolvedValueOnce({ input: { ...input, reveal: null }, unparsed: [] })
    expect((await get()).status).toBe(404)
    const { result } = input
    if (!result || !('moveBps' in result.message)) throw new Error('Fixture must include a scored race')
    const changed = { ...result, message: { ...result.message, moveBps: result.message.moveBps + 1 } }
    vi.mocked(loadRound).mockResolvedValueOnce({ input: { ...input, result: changed }, unparsed: [] })
    expect((await get()).status).toBe(404)
  })

  it('rejects invalid IDs and fails closed with unavailable or mismatched signer configuration', async () => {
    expect((await get('r-2026-02-30T11:50Z')).status).toBe(400)
    vi.stubEnv('GHOST_ROUND_ATTESTATION_SEED', '')
    expect((await get()).status).toBe(503)
    expect(loadRound).not.toHaveBeenCalled()
    vi.stubEnv('GHOST_ROUND_ATTESTATION_SEED', '07'.repeat(32))
    expect((await get()).status).toBe(503)
  })
})
