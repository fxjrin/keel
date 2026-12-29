import { join } from 'node:path'
import { type StoredEvent, getHealth } from './events.js'
import { parseOracleRounds } from './oracle.js'
import { readJson, readJsonl, writeJson } from './store.js'
import { type Coverage, backfillPath, syncSource } from './sync.js'
import type { PriceBook } from './valuation.js'
import { FEEDS, VENUES } from './venues.js'

export const SOURCES: readonly { id: string; contract: string }[] = [...VENUES, ...FEEDS]

export const coveragePath = (evidenceDir: string): string =>
  join(evidenceDir, 'backfill', 'coverage.json')

const dedupe = (events: readonly StoredEvent[]): StoredEvent[] => {
  const seen = new Set<string>()
  return events
    .filter((event) => (seen.has(event.id) ? false : (seen.add(event.id), true)))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export interface EventLog {
  events(sourceId: string): readonly StoredEvent[]
  coverage(sourceId: string): Coverage | undefined
  book(): PriceBook
  /** Appends new events of every source to disk and memory; returns how many arrived. */
  tail(): Promise<number>
}

/** Loads the backfilled events of every venue and feed, and keeps them current on `tail`. */
export async function openEventLog(rpcUrl: string, evidenceDir: string): Promise<EventLog> {
  const loaded = await Promise.all(
    SOURCES.map(
      async (source) =>
        [
          source.id,
          dedupe(await readJsonl<StoredEvent>(backfillPath(evidenceDir, source.id))),
        ] as const,
    ),
  )
  let events = new Map(loaded)
  let coverage = (await readJson<Record<string, Coverage>>(coveragePath(evidenceDir))) ?? {}
  const roundsOf = (): PriceBook => ({
    fx: parseOracleRounds(events.get('reflector-fx') ?? []),
    cex: parseOracleRounds(events.get('reflector-cex') ?? []),
  })
  let book = roundsOf()

  return {
    events: (id) => events.get(id) ?? [],
    coverage: (id) => coverage[id],
    book: () => book,
    tail: async () => {
      const { oldestLedger } = await getHealth(rpcUrl)
      const results = await Promise.all(
        SOURCES.map(async (source) => {
          const result = await syncSource(
            rpcUrl,
            evidenceDir,
            source.id,
            source.contract,
            coverage[source.id],
            oldestLedger,
          )
          return { id: source.id, ...result }
        }),
      )
      events = new Map(
        SOURCES.map((source) => {
          const added = results.find((r) => r.id === source.id)?.added ?? []
          const current = events.get(source.id) ?? []
          return [source.id, added.length > 0 ? dedupe([...current, ...added]) : current]
        }),
      )
      coverage = { ...coverage, ...Object.fromEntries(results.map((r) => [r.id, r.coverage])) }
      await writeJson(coveragePath(evidenceDir), coverage)
      const arrived = results.reduce((sum, r) => sum + r.added.length, 0)
      const feedsChanged = results.some(
        (r) => r.added.length > 0 && FEEDS.some((feed) => feed.id === r.id),
      )
      if (feedsChanged) book = roundsOf()
      return arrived
    },
  }
}
