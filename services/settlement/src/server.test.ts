import express from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { loadConfig } from './config.js'
import { createContext } from './ctx.js'
import { createLogger } from './log.js'
import { createServer } from './server.js'

const TOKEN = 'test-token'

function app(token = TOKEN) {
  const ctx = createContext(loadConfig({ INTERNAL_TOKEN: token }), { log: createLogger(() => {}) })
  const router = express.Router()
  router.get('/ping', (_req, res) => {
    res.json({ pong: true })
  })
  router.post('/echo', (req, res) => {
    res.json(req.body)
  })
  return createServer(ctx, [router])
}

describe('GET /health', () => {
  it('answers with the contract shape without a token', async () => {
    const res = await request(app()).get('/health')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true, lastRound: null, quoteChain: 1 })
  })
})

describe('internal token', () => {
  it('rejects a missing token with 401', async () => {
    const res = await request(app()).get('/internal/ping')
    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('UNAUTHORIZED')
  })

  it('rejects a wrong token with 401', async () => {
    const res = await request(app()).get('/internal/ping').set('x-internal-token', 'nope')
    expect(res.status).toBe(401)
  })

  it('rejects everything when INTERNAL_TOKEN is unset', async () => {
    const res = await request(app('')).get('/internal/ping').set('x-internal-token', '')
    expect(res.status).toBe(401)
  })

  it('passes the right token through to the mounted router', async () => {
    const res = await request(app()).get('/internal/ping').set('x-internal-token', TOKEN)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ pong: true })
  })

  it('does not protect /health', async () => {
    const res = await request(app()).get('/health')
    expect(res.status).toBe(200)
  })
})

describe('errors', () => {
  it('returns 400 for a malformed JSON body from an authorised caller', async () => {
    const res = await request(app())
      .post('/internal/echo')
      .set('x-internal-token', TOKEN)
      .set('content-type', 'application/json')
      .send('{"bad":')
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('BAD_REQUEST')
  })

  it('returns 404 with the error shape for an unknown route', async () => {
    const res = await request(app()).get('/nope')
    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('NOT_FOUND')
  })
})
