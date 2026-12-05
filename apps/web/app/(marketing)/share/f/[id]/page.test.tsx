import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, getFortune } from '@/lib/api'
import { mockFortune } from '@/lib/mock'

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'ghost-race-psi.vercel.app', 'x-forwarded-proto': 'https' }),
}))
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getFortune: vi.fn(),
}))

import { SealedCard } from '@/components/share/SealedCard'
import SharePage, { generateMetadata } from './page'

const getFortuneMock = vi.mocked(getFortune)
const REVEALED = 'f-2b3c4d5e'
const SEALED = 'f-1a2b3c4d'
const ENCODED_REVEALED = 'f-%32b3c4d5e'
const claimOf = (id: string) => mockFortune(id)!.reveal!.plan.text

const params = (id: string) => Promise.resolve({ id })

beforeEach(() => {
  getFortuneMock.mockReset()
})

describe('/share/f/[id] metadata', () => {
  it('decodes the fortune ID before loading it and points the image at the decoded ID', async () => {
    getFortuneMock.mockResolvedValue(mockFortune(REVEALED)!)
    const meta = await generateMetadata({ params: params(ENCODED_REVEALED) })
    expect(getFortuneMock).toHaveBeenCalledWith(REVEALED)
    expect(getFortuneMock).not.toHaveBeenCalledWith(ENCODED_REVEALED)
    expect(meta.openGraph?.images).toEqual([`https://ghost-race-psi.vercel.app/share/f/${REVEALED}/opengraph-image`])
    expect(String(meta.title)).toContain('| Fortune')
  })

  it('is not found for a fortune that does not exist', async () => {
    getFortuneMock.mockRejectedValue(
      new ApiError({ status: 404, code: 'FORTUNE_NOT_FOUND', message: 'No fortune.', hint: 'Check the link.', body: null }),
    )
    await expect(generateMetadata({ params: params(REVEALED) })).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('is not found without calling the API for a malformed ID', async () => {
    await expect(generateMetadata({ params: params('x-1') })).rejects.toThrow('NEXT_NOT_FOUND')
    expect(getFortuneMock).not.toHaveBeenCalled()
  })
})

describe('/share/f/[id] page', () => {
  it('decodes the fortune ID and shows the revealed card with its claim', async () => {
    getFortuneMock.mockResolvedValue(mockFortune(REVEALED)!)
    const html = renderToString(await SharePage({ params: params(ENCODED_REVEALED) }))
    expect(getFortuneMock).toHaveBeenCalledWith(REVEALED)
    expect(html).toContain(claimOf(REVEALED))
  })

  it('shows the sealed card and keeps the claim hidden until the reveal', async () => {
    getFortuneMock.mockResolvedValue(mockFortune(SEALED)!)
    const sealed = mockFortune(SEALED)!
    const html = renderToString(await SharePage({ params: params(SEALED) }))
    expect(html).toBe(renderToString(<SealedCard deadline={sealed.deadline} commit={sealed.commit} />))
  })

  it('is not found for a fortune that does not exist', async () => {
    getFortuneMock.mockRejectedValue(
      new ApiError({ status: 404, code: 'FORTUNE_NOT_FOUND', message: 'No fortune.', hint: 'Check the link.', body: null }),
    )
    await expect(SharePage({ params: params(REVEALED) })).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('is not found without calling the API for a malformed ID', async () => {
    await expect(SharePage({ params: params('x-1') })).rejects.toThrow('NEXT_NOT_FOUND')
    expect(getFortuneMock).not.toHaveBeenCalled()
  })

  it('surfaces an API failure instead of showing not found', async () => {
    getFortuneMock.mockRejectedValue(
      new ApiError({ status: 500, code: 'UNKNOWN', message: 'The API failed.', hint: 'Try again.', body: null }),
    )
    await expect(SharePage({ params: params(REVEALED) })).rejects.toThrow('The API failed.')
  })
})
