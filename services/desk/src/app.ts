import { Hono } from 'hono'
import { cors } from 'hono/cors'
import type { ReplayReader } from './replay-files.js'
import type { Sampler } from './sampler.js'

export interface AppOptions {
  sampler: Pick<Sampler, 'latest' | 'series'>
  allowedOrigins: string[]
  replay?: ReplayReader
}

const byAbsoluteDeviation = (a: number | null, b: number | null): number =>
  Math.abs(b ?? -1) - Math.abs(a ?? -1)

export function createApp({ sampler, allowedOrigins, replay }: AppOptions): Hono {
  const app = new Hono()
  app.use('*', cors({ origin: allowedOrigins, allowMethods: ['GET'] }))
  app.onError((_error, c) => c.json({ error: 'internal error' }, 500))

  app.get('/health', (c) => {
    const latest = sampler.latest()
    return c.json({ ok: latest !== undefined, updated_at: latest?.updated_at ?? null })
  })

  app.get('/desk', (c) => {
    const latest = sampler.latest()
    if (!latest) return c.json({ error: 'no sample yet' }, 503)
    const rows = [...latest.rows].sort((a, b) =>
      byAbsoluteDeviation(a.deviation_bps, b.deviation_bps),
    )
    return c.json({ ...latest, rows })
  })

  app.get('/series/:venue', (c) => {
    const series = sampler.series(c.req.param('venue'))
    return series ? c.json(series) : c.json({ error: 'unknown venue' }, 404)
  })

  app.get('/replay', async (c) => {
    const summary = await replay?.summary()
    return summary ? c.json(summary) : c.json({ error: 'no replay yet' }, 404)
  })

  app.get('/replay/:venue', async (c) => {
    const result = await replay?.venue(c.req.param('venue'))
    return result ? c.json(result) : c.json({ error: 'unknown venue or no replay yet' }, 404)
  })

  return app
}
