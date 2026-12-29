import { join } from 'node:path'
import type { Json } from './json.js'
import { readJson } from './store.js'
import { VENUES } from './venues.js'

export const replayDir = (evidenceDir: string): string => join(evidenceDir, 'replay')

export const replaySummaryPath = (evidenceDir: string): string =>
  join(replayDir(evidenceDir), 'summary.json')

export const replayVenuePath = (evidenceDir: string, venueId: string): string =>
  join(replayDir(evidenceDir), `${venueId}.json`)

export interface ReplayReader {
  summary(): Promise<Json | undefined>
  venue(venueId: string): Promise<Json | undefined>
}

/** Reads the files `pnpm replay` writes; only a known venue id maps to a path. */
export function replayReader(evidenceDir: string): ReplayReader {
  return {
    summary: () => readJson<Json>(replaySummaryPath(evidenceDir)),
    venue: (venueId) =>
      VENUES.some((v) => v.id === venueId)
        ? readJson<Json>(replayVenuePath(evidenceDir, venueId))
        : Promise.resolve(undefined),
  }
}
