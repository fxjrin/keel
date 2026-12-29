import { loadConfig, type DeskConfig } from './config.js'
import { openEventLog } from './history.js'
import { type Sampler, createSampler } from './sampler.js'

const warn = (message: string): void => {
  process.stderr.write(`${new Date().toISOString()} ${message}\n`)
}

/** Starts the sampler: one pass now, then one every interval, never two at once. */
export async function startSampler(): Promise<{ config: DeskConfig; sampler: Sampler }> {
  const config = loadConfig()
  const log = await openEventLog(config.rpcUrl, config.evidenceDir)
  const sampler = await createSampler(config, log, warn)
  let running = false
  const run = async (): Promise<void> => {
    if (running) return
    running = true
    try {
      const snapshot = await sampler.tick()
      process.stdout.write(
        `${snapshot.updated_at} ledger ${snapshot.ledger}: ${snapshot.rows.length} venues sampled\n`,
      )
    } catch (error: unknown) {
      warn(`sample failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      running = false
    }
  }
  process.stdout.write(`sampling ${config.rpcUrl} every ${config.sampleIntervalMs / 1000} s\n`)
  await run()
  setInterval(() => void run(), config.sampleIntervalMs)
  return { config, sampler }
}
