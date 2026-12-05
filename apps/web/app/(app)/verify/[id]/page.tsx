'use client'

import { useParams } from 'next/navigation'
import { PageHeader } from '@/components/ui/PageHeader'
import { VerifyPanel } from '@/components/verify/VerifyPanel'
import { roundParam } from '@/components/verify/input'

export default function VerifyPage() {
  const { id } = useParams<{ id: string }>()
  return (
    <div className="flex flex-col gap-8">
      <PageHeader eyebrow="Verify" title="Verify" description={<span className="break-all font-mono text-sm">{roundParam(id)}</span>} />
      <VerifyPanel key={id} id={roundParam(id)} />
    </div>
  )
}
