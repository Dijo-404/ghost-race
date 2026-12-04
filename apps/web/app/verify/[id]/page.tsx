'use client'

import { useParams } from 'next/navigation'
import { VerifyPanel } from '@/components/verify/VerifyPanel'
import { roundParam } from '@/components/verify/input'

export default function VerifyPage() {
  const { id } = useParams<{ id: string }>()
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Verify</h1>
      <VerifyPanel id={roundParam(id)} />
    </>
  )
}
