import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { loadConfig } from './config.js'
import { openEventLog } from './history.js'
import { isReplayable } from './replay.js'
import { type VerifiedVenues, runVenue } from './replay-checks.js'
import { replayVenuePath } from './replay-files.js'
import type { VenueReplay } from './replay-report.js'
import { readJson } from './store.js'
import { VENUES } from './venues.js'

const FIGURES = ['window', 'mandate', 'reconstruction', 'observed', 'kept', 'keel'] as const

const config = loadConfig()
const log = await openEventLog(config.rpcUrl, config.evidenceDir)
const verified = await readJson<VerifiedVenues>(join(config.evidenceDir, 'mainnet-venues.json'))
if (!verified) throw new Error('evidence/mainnet-venues.json is missing')
const oracle = [...log.events('reflector-fx'), ...log.events('reflector-cex')]

let failed = 0
for (const venue of VENUES.filter(isReplayable)) {
  const recorded = await readJson<VenueReplay>(replayVenuePath(config.evidenceDir, venue.id))
  if (!recorded) throw new Error(`the replay of ${venue.id} is missing`)
  const { replay, reserveRead } = runVenue(
    log,
    verified,
    venue,
    oracle,
    recorded.window.last_ledger,
  )
  const rebuilt = JSON.parse(JSON.stringify(replay)) as VenueReplay
  const different = FIGURES.filter((f) => !isDeepStrictEqual(rebuilt[f], recorded[f]))
  const problems = [
    ...different.map((f) => `${f} differs from evidence/replay`),
    ...(reserveRead?.matches === false ? ['the rebuilt reserves differ from the pool'] : []),
  ]
  if (problems.length > 0) failed += 1
  process.stdout.write(
    `${problems.length === 0 ? 'ok  ' : 'FAIL'} replay ${recorded.label}: off its rate ` +
      `${Math.round(replay.observed.hours_outside_band)} h, with Keel ` +
      `${Math.round(replay.kept.hours_outside_band)} h, ` +
      `${replay.reconstruction.exact_swaps} of ${replay.reconstruction.swaps} recorded swaps reproduced\n` +
      problems.map((p) => `       ${p}\n`).join(''),
  )
}
if (failed > 0) process.exitCode = 1
