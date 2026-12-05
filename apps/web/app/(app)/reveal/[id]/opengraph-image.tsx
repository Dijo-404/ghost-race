import { ImageResponse } from 'next/og'
import { ogText } from '@/components/reveal/verdict'
import { roundParam } from '@/components/verify/input'
import { getRound } from '@/lib/api'

export const alt = 'Ghost Race round result'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const text = await getRound(roundParam(id)).then(ogText, () => 'Ghost Race')
  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          width: '100%',
          height: '100%',
          padding: 80,
          background: '#0c0d10',
          color: '#ebe9e3',
          fontSize: 64,
          fontWeight: 600,
        }}
      >
        <div style={{ display: 'flex', color: '#8a8f9c', fontSize: 32, marginBottom: 32 }}>Ghost Race</div>
        <div style={{ display: 'flex' }}>{text}</div>
      </div>
    ),
    size,
  )
}
