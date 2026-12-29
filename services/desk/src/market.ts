import { assetParams } from './horizon.js'
import { withRetry } from './rpc.js'
import { type PriceBook, usdAt } from './valuation.js'
import { TOKENS, type TokenKey } from './venues.js'

interface Aggregation {
  timestamp: string | number
  trade_count: string | number
  base_volume: string
  counter_volume: string
}

interface AggregationPage {
  _embedded?: { records?: Aggregation[] }
}

const HOUR_MS = 3_600_000
const HALF_HOUR_S = 1_800
const PAGE_LIMIT = 200

/** One hour of classic Stellar trades of a pair: SDEX order book fills and classic AMM swaps. */
interface Bucket {
  at: number
  trades: number
  base: number
  counter: number
}

async function hourlyBuckets(
  horizonUrl: string,
  base: TokenKey,
  counter: TokenKey,
  startMs: number,
  endMs: number,
): Promise<Bucket[]> {
  const buckets: Bucket[] = []
  for (let from = startMs; from < endMs; from += PAGE_LIMIT * HOUR_MS) {
    const query = new URLSearchParams({
      ...assetParams('base', TOKENS[base]),
      ...assetParams('counter', TOKENS[counter]),
      start_time: String(from),
      end_time: String(Math.min(endMs, from + PAGE_LIMIT * HOUR_MS)),
      resolution: String(HOUR_MS),
      limit: String(PAGE_LIMIT),
      order: 'asc',
    })
    const page = await withRetry(async () => {
      const response = await fetch(`${horizonUrl}/trade_aggregations?${query}`, {
        signal: AbortSignal.timeout(20_000),
      })
      if (!response.ok) throw new Error(`trade_aggregations returned HTTP ${response.status}`)
      return (await response.json()) as AggregationPage
    })
    const records = page._embedded?.records ?? []
    buckets.push(
      ...records.map((r) => ({
        at: Math.floor(Number(r.timestamp) / 1000),
        trades: Number(r.trade_count),
        base: Number(r.base_volume),
        counter: Number(r.counter_volume),
      })),
    )
  }
  return buckets
}

export interface MarketCheck {
  pair: string
  source: string
  trades: number
  base_volume: number
  counter_volume: number
  /** Counter units per base unit over the window, volume weighted. */
  vwap: number
  /** Gap of what the market paid from the Reflector fair price of the same volume, hour by hour. */
  vwap_deviation_bps: number | null
}

const round = (value: number, digits: number): number => Number(value.toFixed(digits))

// Two issuers use the code EURC, so the issuer's home domain goes in the label.
const label = (key: TokenKey): string => {
  const token = TOKENS[key]
  return token.homeDomain ? `${token.code} (${token.homeDomain})` : token.code
}

/**
 * Classic-market price of `base` in `counter` over the window against the Reflector fair price, to
 * tell a gap that only one Soroban pool shows from one every Stellar venue shows.
 */
export async function marketCheck(
  horizonUrl: string,
  book: PriceBook,
  base: TokenKey,
  counter: TokenKey,
  startMs: number,
  endMs: number,
): Promise<MarketCheck> {
  const buckets = await hourlyBuckets(horizonUrl, base, counter, startMs, endMs)
  const fairAt = (at: number): number | null => {
    const baseUsd = usdAt(TOKENS[base].usd, book, at)
    const counterUsd = usdAt(TOKENS[counter].usd, book, at)
    return baseUsd && counterUsd ? Number(baseUsd) / Number(counterUsd) : null
  }
  const priced = buckets.flatMap((b) => {
    const fair = fairAt(b.at + HALF_HOUR_S)
    return fair === null ? [] : [{ ...b, atFair: b.base * fair }]
  })
  const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0)
  const baseVolume = sum(buckets.map((b) => b.base))
  const counterVolume = sum(buckets.map((b) => b.counter))
  const atFair = sum(priced.map((b) => b.atFair))
  const pricedCounter = sum(priced.map((b) => b.counter))
  return {
    pair: `${label(base)}/${label(counter)}`,
    source: 'Horizon trade_aggregations, hourly (SDEX order book and classic AMM trades)',
    trades: sum(buckets.map((b) => b.trades)),
    base_volume: round(baseVolume, 7),
    counter_volume: round(counterVolume, 7),
    vwap: baseVolume > 0 ? round(counterVolume / baseVolume, 10) : 0,
    vwap_deviation_bps: atFair > 0 ? round((pricedCounter / atFair - 1) * 10_000, 2) : null,
  }
}
