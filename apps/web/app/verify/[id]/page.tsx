'use client'

import { useParams } from 'next/navigation'
import { VerifyPanel } from '@/components/verify/VerifyPanel'
import { roundParam } from '@/components/verify/input'

export default function VerifyPage() {
  const { id } = useParams<{ id: string }>()
  return (
    <div className="flex flex-col gap-8">
      <header className="space-y-2 border-b border-line pb-6">
        <h1 className="text-2xl font-semibold tracking-tight lg:text-4xl">Verify</h1>
        <p className="break-all font-mono text-sm text-muted">{roundParam(id)}</p>
      </header>
      <VerifyPanel id={roundParam(id)} />
    </div>
  )
}
