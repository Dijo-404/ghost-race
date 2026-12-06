import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import type { ConsensusMessage, VerifyInput } from '@ghost/protocol/verify'
import { tamperedReveal } from '../components/verify/tamper'

export const ATTESTATION_ALGORITHM = 'ML-DSA-65'

function evidence<T>(entry: ConsensusMessage<T> | null) {
  if (!entry) return null
  const { topicId, sequence, consensusTimestamp } = entry.ref
  return { topicId, sequence, consensusTimestamp, message: entry.message }
}

export function attestationPayload(input: VerifyInput, tamper = false): string {
  const reveal = tamper && input.reveal ? tamperedReveal(input.reveal) : input.reveal
  const quotes = [...input.quotes].sort((a, b) => a.ref.sequence - b.ref.sequence)
  return JSON.stringify({
    domain: 'ghost-race.round-attestation.v1',
    id: input.id,
    ghost: input.ghost,
    commits: input.commits.map(evidence),
    reveal: evidence(reveal),
    quotes: quotes.map(evidence),
    result: evidence(input.result),
  }, (_key, value: unknown) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.keys(value).sort().map((key) => [
      key, (value as Record<string, unknown>)[key],
    ]))
  })
}

export function decodeHex(value: unknown, size: number): Uint8Array | null {
  if (typeof value !== 'string' || value.length !== size * 2 || !/^[0-9a-f]+$/.test(value)) return null
  return Uint8Array.from(value.match(/../g)!, (pair) => Number.parseInt(pair, 16))
}

export function verifyAttestation(
  input: VerifyInput,
  proof: { algorithm?: unknown; signature?: unknown },
  pinnedKey: string,
  tamper = false,
): boolean {
  const key = decodeHex(pinnedKey, ml_dsa65.lengths.publicKey!)
  const signature = decodeHex(proof.signature, ml_dsa65.lengths.signature!)
  if (proof.algorithm !== ATTESTATION_ALGORITHM || !key || !signature) return false
  return ml_dsa65.verify(signature, new TextEncoder().encode(attestationPayload(input, tamper)), key)
}
