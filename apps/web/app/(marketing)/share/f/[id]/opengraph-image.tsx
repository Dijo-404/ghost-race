import { ImageResponse } from 'next/og'
import { ogCopy } from '@/components/share/copy'
import { loadFortune } from '@/components/share/fortune'
import { roundParam } from '@/components/verify/input'

export const alt = "Ghost's Fortune cookie"
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

type Props = {
  params: Promise<{ id: string }>
}

export default async function Image({ params }: Props) {
  const { id } = await params
  const { headline, detail, color } = ogCopy(await loadFortune(roundParam(id)))
  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          width: '100%',
          height: '100%',
          background: '#0c0d10',
          color: '#ebe9e3',
          padding: 72,
        }}
      >
        <div style={{ display: 'flex', fontSize: 30, color: '#8a8f9c' }}>ghost/race · Fortune</div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', fontSize: 96, fontWeight: 700, color }}>{headline}</div>
          {detail && <div style={{ display: 'flex', marginTop: 28, fontSize: 40 }}>{detail}</div>}
        </div>
      </div>
    ),
    { ...size },
  )
}
