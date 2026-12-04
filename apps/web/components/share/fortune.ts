import { notFound } from 'next/navigation'
import { ApiError, getFortune } from '@/lib/api'

const FORTUNE_ID = /^f-[0-9a-f]{8}$/

export async function loadFortune(id: string) {
  if (!FORTUNE_ID.test(id)) notFound()
  try {
    return await getFortune(id)
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound()
    throw err
  }
}
