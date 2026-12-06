import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { verifyRound } from '@ghost/protocol/verify'
import { loadRound, roundParam } from '@/components/verify/input'
import { env } from '@/lib/env'
import { ATTESTATION_ALGORITHM, attestationPayload, decodeHex } from '@/lib/round-attestation'

const RACE_ID = /^r-(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})Z$/

export const maxDuration = 15

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = roundParam((await params).id)
  const minute = RACE_ID.exec(id)?.[1]
  const time = minute ? Date.parse(`${minute}:00Z`) : NaN
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 16) !== minute) {
    return Response.json({ error: 'Invalid race ID.' }, { status: 400 })
  }

  const unavailable = () => Response.json({ error: 'Round attestation unavailable.' }, { status: 503 })
  if (!env.roundAttestationPublicKey || env.useMock) return unavailable()
  const seed = decodeHex(process.env.GHOST_ROUND_ATTESTATION_SEED, ml_dsa65.lengths.seed!)
  if (!seed) {
    return unavailable()
  }

  try {
    const { input } = await loadRound(id)
    const report = await verifyRound(input)
    const valid = input.result?.message.status === 'ok' &&
      report.rules.every((rule) => rule.rule === 'swap_matches_plan' || rule.ok)
    if (!valid) return Response.json({ error: 'No verified score for this round.' }, { status: 404 })

    const { publicKey, secretKey } = ml_dsa65.keygen(seed)
    try {
      const publicKeyHex = Buffer.from(publicKey).toString('hex')
      if (publicKeyHex !== env.roundAttestationPublicKey) return unavailable()
      const payload = attestationPayload(input)
      const signature = ml_dsa65.sign(new TextEncoder().encode(payload), secretKey)
      return Response.json({
        algorithm: ATTESTATION_ALGORITHM,
        publicKey: publicKeyHex,
        payload,
        signature: Buffer.from(signature).toString('hex'),
      }, { headers: { 'Cache-Control': 'public, s-maxage=300' } })
    } finally {
      secretKey.fill(0)
    }
  } catch {
    return Response.json({ error: 'Could not attest this round.' }, { status: 503 })
  } finally {
    seed.fill(0)
  }
}
