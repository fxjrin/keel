import { getRequestListener } from '@hono/node-server'
import { cp } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'
import { createApp } from './app.js'
import { loadConfig } from './config.js'
import { openEventLog } from './history.js'
import { replayReader } from './replay-files.js'
import { createSampler } from './sampler.js'

const warn = (message: string): void => {
  process.stderr.write(`${message}\n`)
}

/** The desk API as one function: it samples when a request finds the last sample too old. */
async function start(): Promise<Hono> {
  const bundled = join(dirname(fileURLToPath(import.meta.url)), 'evidence')
  // The bundle is read-only and the sampler appends to its files.
  const evidenceDir = join(tmpdir(), 'keel-evidence')
  await cp(bundled, evidenceDir, { recursive: true })
  const config = { ...loadConfig(), evidenceDir }
  const log = await openEventLog(config.rpcUrl, evidenceDir)
  const sampler = await createSampler(config, log, warn)
  let running: Promise<unknown> | undefined
  const refresh = async (): Promise<void> => {
    const latest = sampler.latest()
    if (latest && Date.now() - Date.parse(latest.updated_at) < config.sampleIntervalMs) return
    running ??= sampler.tick().finally(() => {
      running = undefined
    })
    await running.catch((error: unknown) => warn(`sample failed: ${String(error)}`))
  }
  const app = new Hono()
  app.use('/api/desk', async (_c, next) => {
    await refresh()
    await next()
  })
  return app.route(
    '/api',
    createApp({ sampler, allowedOrigins: [], replay: replayReader(evidenceDir) }),
  )
}

let app: Promise<Hono> | undefined

const listener = getRequestListener(async (request) => {
  app ??= start()
  try {
    return await (await app).fetch(request)
  } catch (error: unknown) {
    app = undefined
    warn(`start failed: ${String(error)}`)
    return Response.json({ error: 'not ready' }, { status: 503 })
  }
})

export default (request: IncomingMessage, response: ServerResponse): Promise<void> =>
  listener(request, response)
