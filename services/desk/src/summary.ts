import type { StoredEvent } from './events.js'
import type { OracleRound } from './oracle.js'
import { type TradePoint, tradePoints } from './series.js'
import { parseTrades } from './trades.js'
import type { Coverage } from './sync.js'
import { type PriceBook, tokenByContract, usdAt, usdValue } from './valuation.js'
import type { Venue } from './venues.js'

export interface VenueSummary {
  venue: string
  contract: string
  first_ledger: number
  last_ledger: number
  events: number
  events_by_topic: Record<string, number>
  /** Every swap through the pool, including other token pairs of a multi-token pool. */
  swaps: number
  swaps_notional_usd: number
  /** Swaps between the desk coin and quote. */
  trades: number
  buys: number
  sells: number
  trades_notional_usd: number
  first_trade_at: string | null
  last_trade_at: string | null
}

const round2 = (value: number): number => Math.round(value * 100) / 100

const topicName = (event: StoredEvent): string =>
  event.topics
    .slice(0, event.topics[0] === 'SoroswapPair' || event.topics[0] === 'REFLECTOR' ? 2 : 1)
    .map(String)
    .join('.')

export function countTopics(events: readonly StoredEvent[]): Record<string, number> {
  return events.reduce<Record<string, number>>((counts, event) => {
    const name = topicName(event)
    return { ...counts, [name]: (counts[name] ?? 0) + 1 }
  }, {})
}

/** USD value of a swap, from whichever side has a price source at the time of the swap. */
function swapUsd(
  token: string,
  amount: bigint,
  other: string,
  otherAmount: bigint,
  book: PriceBook,
  at: number,
): number {
  for (const [contract, raw] of [
    [token, amount],
    [other, otherAmount],
  ] as const) {
    const meta = tokenByContract(contract)
    const usd = meta ? usdAt(meta.usd, book, at) : null
    if (meta && usd) return usdValue(raw, meta.decimals, usd)
  }
  return 0
}

export function summarizeVenue(
  venue: Venue,
  tokens: readonly string[],
  events: readonly StoredEvent[],
  coverage: Coverage,
  book: PriceBook,
): VenueSummary {
  const swaps = parseTrades(venue.kind, tokens, events)
  const trades: TradePoint[] = tradePoints(venue, tokens, events, book)
  const swapsNotional = swaps.reduce(
    (sum, s) =>
      sum +
      swapUsd(s.tokenOut, s.amountOut, s.tokenIn, s.amountIn, book, Date.parse(s.time) / 1000),
    0,
  )
  return {
    venue: venue.id,
    contract: venue.contract,
    first_ledger: coverage.firstLedger,
    last_ledger: coverage.lastLedger,
    events: events.length,
    events_by_topic: countTopics(events),
    swaps: swaps.length,
    swaps_notional_usd: round2(swapsNotional),
    trades: trades.length,
    buys: trades.filter((t) => t.side === 'buy').length,
    sells: trades.filter((t) => t.side === 'sell').length,
    trades_notional_usd: round2(trades.reduce((sum, t) => sum + (t.notional_usd ?? 0), 0)),
    first_trade_at: trades[0]?.t ?? null,
    last_trade_at: trades.at(-1)?.t ?? null,
  }
}

export interface FeedSummary {
  feed: string
  contract: string
  first_ledger: number
  last_ledger: number
  rounds: number
  first_round_at: string | null
  last_round_at: string | null
  symbols: string[]
}

export function summarizeFeed(
  id: string,
  contract: string,
  rounds: readonly OracleRound[],
  coverage: Coverage,
): FeedSummary {
  const iso = (round: OracleRound | undefined): string | null =>
    round ? new Date(round.timestamp * 1000).toISOString() : null
  return {
    feed: id,
    contract,
    first_ledger: coverage.firstLedger,
    last_ledger: coverage.lastLedger,
    rounds: rounds.length,
    first_round_at: iso(rounds[0]),
    last_round_at: iso(rounds.at(-1)),
    symbols: [...(rounds.at(-1)?.prices.keys() ?? [])],
  }
}
