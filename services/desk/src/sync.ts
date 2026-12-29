import { join } from 'node:path'
import { type EventStart, type StoredEvent, cursorLedger, scanEvents } from './events.js'
import { appendJsonl } from './store.js'

/** How much of a source's event history is on disk. */
export interface Coverage {
  firstLedger: number
  lastLedger: number
  cursor: string
}

export const backfillPath = (evidenceDir: string, sourceId: string): string =>
  join(evidenceDir, 'backfill', `${sourceId}.jsonl`)

// The retention window moves about one ledger every 5 seconds while a scan runs.
const RETENTION_MARGIN_LEDGERS = 60

export interface SyncResult {
  coverage: Coverage
  added: StoredEvent[]
}

/**
 * Appends every event of one contract since the stored cursor (or since the oldest retained
 * ledger) to its JSONL file. A cursor older than the retention window restarts at the oldest ledger.
 */
export async function syncSource(
  rpcUrl: string,
  evidenceDir: string,
  sourceId: string,
  contractId: string,
  previous: Coverage | undefined,
  oldestLedger: number,
): Promise<SyncResult> {
  const resumable = previous && previous.lastLedger > oldestLedger + RETENTION_MARGIN_LEDGERS
  const startLedger = oldestLedger + RETENTION_MARGIN_LEDGERS
  const start: EventStart = resumable ? { cursor: previous.cursor } : { startLedger }
  const firstLedger = resumable ? previous.firstLedger : startLedger
  const path = backfillPath(evidenceDir, sourceId)
  let added: StoredEvent[] = []
  let cursor = resumable ? previous.cursor : ''
  let lastLedger = resumable ? previous.lastLedger : startLedger
  for await (const page of scanEvents(rpcUrl, contractId, start)) {
    await appendJsonl(path, page.events)
    added = [...added, ...page.events]
    cursor = page.cursor
    lastLedger = Math.min(page.latestLedger, Math.max(lastLedger, cursorLedger(page.cursor)))
  }
  return { coverage: { firstLedger, lastLedger, cursor }, added }
}
