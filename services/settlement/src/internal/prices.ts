import { PAIR } from '@ghost/protocol/constants'
import { Router } from 'express'
import { ring, type Ring } from '../prices.js'

const MAX_MINUTES = 240

export function createPricesRouter(source: Ring = ring, clock: () => Date = () => new Date()): Router {
  const router = Router()
  router.get('/prices', (req, res) => {
    const raw = req.query.minutes ?? '60'
    const minutes = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN
    if (!(minutes >= 1 && minutes <= MAX_MINUTES)) {
      res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'minutes must be an integer from 1 to 240.' } })
      return
    }
    const cutoffMs = clock().getTime() - minutes * 60_000
    res.json({ pair: `${PAIR.tokenIn}/${PAIR.tokenOut}`, samples: source.since(cutoffMs) })
  })
  return router
}

export default createPricesRouter()
