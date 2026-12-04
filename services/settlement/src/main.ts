import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Router } from 'express'
import { loadConfig } from './config.js'
import { createContext, type Job } from './ctx.js'
import { loadModules } from './loader.js'
import { createServer } from './server.js'

const here = dirname(fileURLToPath(import.meta.url))

async function main(): Promise<void> {
  const config = loadConfig()
  const ctx = createContext(config)

  const jobs = await loadModules<Job>(join(here, 'jobs'))
  const routers = (await loadModules<Router>(join(here, 'internal'))).map((loaded) => loaded.value)

  const http = createServer(ctx, routers).listen(config.SETTLEMENT_PORT, () => {
    ctx.log.info('listening', { port: config.SETTLEMENT_PORT, jobs: jobs.map((job) => job.value.name) })
  })

  const stops: Array<() => Promise<void>> = []
  for (const { file, value: job } of jobs) {
    const stop = await job.start(ctx)
    if (stop) stops.push(stop)
    ctx.log.info('job started', { job: job.name, file })
  }

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    ctx.log.info('shutting down', { signal })
    http.close()
    http.closeAllConnections()
    for (const stop of stops.reverse()) {
      await stop().catch((err: unknown) => ctx.log.error('stop failed', { error: String(err) }))
    }
    await ctx.close()
    process.exit(0)
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void shutdown(signal))
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`settlement failed to start: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
})
