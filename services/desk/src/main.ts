import { serve } from '@hono/node-server'
import { createApp } from './app.js'
import { startSampler } from './loop.js'
import { replayReader } from './replay-files.js'

const { config, sampler } = await startSampler()
const app = createApp({
  sampler,
  allowedOrigins: config.allowedOrigins,
  replay: replayReader(config.evidenceDir),
})

serve({ fetch: app.fetch, port: config.port }, (info) => {
  process.stdout.write(
    `desk api on http://localhost:${info.port} (/desk, /series/:venue, /replay, /replay/:venue)\n`,
  )
})
