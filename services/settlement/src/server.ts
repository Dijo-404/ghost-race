import express, { type NextFunction, type Request, type Response, type Router } from 'express'
import { requireInternalToken } from './auth.js'
import type { Context } from './ctx.js'

export function createServer(ctx: Context, routers: Router[] = []): express.Express {
  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '16kb' }))

  app.get('/health', (_req, res) => {
    res.json({ ok: true, lastRound: null, quoteChain: ctx.config.QUOTE_CHAIN_ID })
  })

  app.use('/internal', requireInternalToken(ctx.config.INTERNAL_TOKEN), ...routers)

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No such route.' } })
  })

  // Express only treats a middleware as an error handler when it declares all four parameters.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number }).status
    if (status && status < 500) {
      res.status(status).json({ error: { code: 'BAD_REQUEST', message: 'Request could not be parsed.' } })
      return
    }
    ctx.log.error('request failed', { error: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Settlement hit an internal error.' } })
  })

  return app
}
