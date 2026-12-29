import type { StoredEvent } from './events.js'

/** One Reflector price round: every symbol's USD price at `timestamp`, 14 decimals. */
export interface OracleRound {
  /** Round time in seconds. */
  timestamp: number
  ledger: number
  prices: ReadonlyMap<string, bigint>
}

const isPair = (value: unknown): value is [string, string] =>
  Array.isArray(value) &&
  value.length === 2 &&
  typeof value[0] === 'string' &&
  typeof value[1] === 'string'

/**
 * Reflector emits ("REFLECTOR", "update", timestamp_ms) with {update_data: [[symbol, price]]} for
 * every round, so its events hold the full price history the contract itself keeps for only a day.
 */
export function parseOracleRounds(events: readonly StoredEvent[]): OracleRound[] {
  return events
    .flatMap((event) => {
      const [scope, name, timestampMs] = event.topics
      if (scope !== 'REFLECTOR' || name !== 'update' || typeof timestampMs !== 'string') return []
      const data = event.data
      if (typeof data !== 'object' || data === null || Array.isArray(data)) return []
      const updates = data.update_data
      if (!Array.isArray(updates)) return []
      const prices = new Map(
        updates.filter(isPair).map(([symbol, price]) => [symbol, BigInt(price)]),
      )
      return [{ timestamp: Number(BigInt(timestampMs) / 1000n), ledger: event.ledger, prices }]
    })
    .sort((a, b) => a.timestamp - b.timestamp)
}

export interface PricePoint {
  price: bigint
  timestamp: number
}

/** The latest price of `symbol` published at or before `at` (seconds), from rounds sorted by time. */
export function priceAt(
  rounds: readonly OracleRound[],
  symbol: string,
  at: number,
): PricePoint | null {
  let low = 0
  let high = rounds.length - 1
  let found = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (rounds[mid]!.timestamp <= at) {
      found = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  for (let i = found; i >= 0; i--) {
    const price = rounds[i]!.prices.get(symbol)
    if (price !== undefined) return { price, timestamp: rounds[i]!.timestamp }
  }
  return null
}
