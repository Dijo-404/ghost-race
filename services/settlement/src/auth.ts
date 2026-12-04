import { timingSafeEqual } from 'node:crypto'
import type { RequestHandler } from 'express'

export function requireInternalToken(expected: string): RequestHandler {
  const want = Buffer.from(expected)
  return (req, res, next) => {
    const got = Buffer.from(req.get('x-internal-token') ?? '')
    // An unset INTERNAL_TOKEN must reject every call, not match an empty header.
    const ok = want.length > 0 && got.length === want.length && timingSafeEqual(got, want)
    if (!ok) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Missing or wrong x-internal-token header.' } })
      return
    }
    next()
  }
}
