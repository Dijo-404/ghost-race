import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { RevealedCard } from '@/components/share/RevealedCard'
import { SealedCard } from '@/components/share/SealedCard'
import { ogCopy, siteOrigin } from '@/components/share/copy'
import { loadFortune } from '@/components/share/fortune'
import { roundParam } from '@/components/verify/input'

type Props = {
  params: Promise<{ id: string }>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id: rawId } = await params
  const id = roundParam(rawId)
  const h = await headers()
  const fortune = await loadFortune(id)
  const { headline, detail } = ogCopy(fortune)
  const origin = siteOrigin(h.get('x-forwarded-host') ?? h.get('host'), h.get('x-forwarded-proto'))
  return {
    title: `${headline} | Fortune`,
    description: detail,
    openGraph: { images: [`${origin}/share/f/${id}/opengraph-image`] },
  }
}

export default async function SharePage({ params }: Props) {
  const { id: rawId } = await params
  const fortune = await loadFortune(roundParam(rawId))
  if (fortune.state === 'sealed') {
    return <SealedCard deadline={fortune.deadline} commit={fortune.commit} />
  }
  return <RevealedCard fortune={fortune} />
}
