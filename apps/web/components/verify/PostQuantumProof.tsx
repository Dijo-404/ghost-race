'use client'

import { useState } from 'react'
import type { VerifyInput } from '@ghost/protocol/verify'
import { env } from '../../lib/env'
import { Button } from '../ui/Button'

type Status = 'idle' | 'checking' | 'unavailable' | { clean: boolean; tampered: boolean }

export function PostQuantumProof({ input, tamper }: { input: VerifyInput; tamper: boolean }) {
  const [status, setStatus] = useState<Status>('idle')
  const href = `/api/round-attestation/${encodeURIComponent(input.id)}`
  const valid = typeof status === 'object' && (tamper ? status.tampered : status.clean)

  async function check() {
    setStatus('checking')
    try {
      const [response, { verifyAttestation }] = await Promise.all([
        fetch(href, { signal: AbortSignal.timeout(12000) }),
        import('../../lib/round-attestation'),
      ])
      if (!response.ok) throw new Error('Attestation unavailable')
      const proof: { algorithm?: unknown; signature?: unknown } = await response.json()
      const key = env.roundAttestationPublicKey
      setStatus({
        clean: verifyAttestation(input, proof, key),
        tampered: verifyAttestation(input, proof, key, true),
      })
    } catch {
      setStatus('unavailable')
    }
  }

  return (
    <section aria-labelledby="round-attestation" className="flex flex-col gap-3 rounded-xl border border-edge bg-surface-1 p-4">
      <h3 id="round-attestation" className="font-semibold text-paper">Post-quantum proof</h3>
      <p className="text-sm text-muted">Check an ML-DSA-65 signature over this round’s seal, reveal, quotes and score.</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={check} disabled={status === 'checking'}>
          Check signature
        </Button>
        <p role="status" className={valid ? 'text-sm text-win' : typeof status === 'object' ? 'text-sm text-fail' : 'text-sm text-muted'}>
          {status === 'checking' && 'Checking signature…'}
          {status === 'unavailable' && 'Signature unavailable. Try again.'}
          {typeof status === 'object' && (valid ? 'Signature verified' : 'Signature does not match this evidence')}
        </p>
      </div>
      {valid && (
        <a href={href} className="self-start text-sm text-primary-hover underline underline-offset-4">
          Open signed evidence
        </a>
      )}
    </section>
  )
}
