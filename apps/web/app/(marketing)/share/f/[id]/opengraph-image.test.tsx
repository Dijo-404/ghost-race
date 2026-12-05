import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockFortune } from '@/lib/mock'

const share = vi.hoisted(() => ({ loadFortune: vi.fn() }))

vi.mock('next/og', () => ({
  ImageResponse: class {
    constructor(readonly element: unknown) {}
  },
}))
vi.mock('@/components/share/fortune', () => ({ loadFortune: share.loadFortune }))

import Image from './opengraph-image'

const FORTUNE_ID = 'f-2b3c4d5e'

beforeEach(() => {
  share.loadFortune.mockReset()
  share.loadFortune.mockResolvedValue(mockFortune(FORTUNE_ID))
})

describe('/share/f/[id] opengraph image', () => {
  it('loads the fortune for the decoded route id', async () => {
    await Image({ params: Promise.resolve({ id: 'f-%32b3c4d5e' }) })
    expect(share.loadFortune).toHaveBeenCalledWith(FORTUNE_ID)
    expect(share.loadFortune).not.toHaveBeenCalledWith('f-%32b3c4d5e')
  })
})
