import { type Json, base64ToJson } from './json.js'
import { jsonRpc } from './rpc.js'

/** One contract event as getEvents returns it over JSON-RPC (XDR fields in base64). */
export interface RawEvent {
  type: string
  ledger: number
  ledgerClosedAt: string
  contractId: string
  id: string
  txHash: string
  topic: string[]
  value: string
}

/** One decoded event as stored in the backfill JSONL; the raw XDR is kept for re-decoding. */
export interface StoredEvent {
  id: string
  ledger: number
  ledgerClosedAt: string
  txHash: string
  contractId: string
  topics: Json[]
  data: Json
  xdr: { topics: string[]; data: string }
}

interface GetEventsResult {
  events: RawEvent[]
  cursor: string
  latestLedger: number
  oldestLedger: number
}

export function decodeEvent(raw: RawEvent): StoredEvent {
  return {
    id: raw.id,
    ledger: raw.ledger,
    ledgerClosedAt: raw.ledgerClosedAt,
    txHash: raw.txHash,
    contractId: raw.contractId,
    topics: raw.topic.map(base64ToJson),
    data: base64ToJson(raw.value),
    xdr: { topics: raw.topic, data: raw.value },
  }
}

/** The ledger a paging cursor points into: the high 32 bits of its TOID. */
export function cursorLedger(cursor: string): number {
  const [toid = '0'] = cursor.split('-')
  return Number(BigInt(toid) >> 32n)
}

export interface EventPage {
  events: StoredEvent[]
  cursor: string
  latestLedger: number
  oldestLedger: number
}

export type EventStart = { startLedger: number } | { cursor: string }

const PAGE_LIMIT = 1000

/**
 * Pages through every event of one contract from `start` up to the ledger that was latest when
 * the scan began. The RPC scans a bounded ledger range per call, so a short page is not the end.
 */
export async function* scanEvents(
  rpcUrl: string,
  contractId: string,
  start: EventStart,
): AsyncGenerator<EventPage> {
  const filters = [{ type: 'contract', contractIds: [contractId] }]
  let position: EventStart = start
  let endLedger: number | undefined
  for (;;) {
    const params =
      'cursor' in position
        ? { filters, pagination: { cursor: position.cursor, limit: PAGE_LIMIT } }
        : { startLedger: position.startLedger, filters, pagination: { limit: PAGE_LIMIT } }
    const result = await jsonRpc<GetEventsResult>(rpcUrl, 'getEvents', params)
    endLedger ??= result.latestLedger
    yield {
      events: result.events.map(decodeEvent),
      cursor: result.cursor,
      latestLedger: result.latestLedger,
      oldestLedger: result.oldestLedger,
    }
    const unchanged = 'cursor' in position && position.cursor === result.cursor
    if (unchanged || cursorLedger(result.cursor) >= endLedger) return
    position = { cursor: result.cursor }
  }
}

export interface Health {
  latestLedger: number
  oldestLedger: number
  ledgerRetentionWindow: number
}

export const getHealth = (rpcUrl: string): Promise<Health> =>
  jsonRpc<Health>(rpcUrl, 'getHealth', undefined)
