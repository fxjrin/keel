import type { StoredEvent } from './events.js'
import { PRICE_SCALE, deviationBps, spotPrice, toNumber, PRICE_DECIMALS } from './math.js'
import { parseReserveUpdates, parseTrades, toMarketTrade } from './trades.js'
import { type PriceBook, fairAt, usdAt, usdValue } from './valuation.js'
import { TOKENS, type Venue, isConstantProduct } from './venues.js'

export interface SeriesPoint {
  t: string
  ledger: number
  spot: number
  fair: number
  deviation_bps: number
}

export interface TradePoint {
  t: string
  ledger: number
  tx: string
  side: 'buy' | 'sell'
  coin_amount: number
  quote_amount: number
  /** Average execution price in quote per coin, fee included. */
  price: number
  price_deviation_bps: number | null
  /** Pool spot right after the trade, where the pool reports reserves that price it. */
  spot_after: number | null
  deviation_bps_after: number | null
  notional_usd: number | null
}

const seconds = (iso: string): number => Math.floor(Date.parse(iso) / 1000)

const round6 = (value: number): number => Math.round(value * 1e6) / 1e6

const Q192 = 2n ** 192n

/**
 * Spot in quote per coin from a concentrated pool's ("pool_state") event, whose first value is
 * sqrt(token1 per token0) in Q64.96.
 */
function concentratedSpots(
  events: readonly StoredEvent[],
  coinIsToken0: boolean,
): { event: StoredEvent; spot: bigint }[] {
  return events.flatMap((event) => {
    const data = event.data
    if (event.topics[0] !== 'pool_state' || !Array.isArray(data)) return []
    const [sqrtPrice] = data
    if (typeof sqrtPrice !== 'string') return []
    const squared = BigInt(sqrtPrice) ** 2n
    if (squared === 0n) return []
    const spot = coinIsToken0 ? (squared * PRICE_SCALE) / Q192 : (Q192 * PRICE_SCALE) / squared
    return [{ event, spot }]
  })
}

/** Pool spot over time from reserve or price events; stable pools have no event-derived spot. */
function spotHistory(
  venue: Venue,
  tokens: readonly string[],
  events: readonly StoredEvent[],
): { t: string; ledger: number; spot: bigint }[] {
  const coin = TOKENS[venue.coin]
  const quote = TOKENS[venue.quote]
  if (venue.kind === 'aquarius-concentrated') {
    return concentratedSpots(events, tokens[0] === coin.contract).map(({ event, spot }) => ({
      t: event.ledgerClosedAt,
      ledger: event.ledger,
      spot,
    }))
  }
  if (!isConstantProduct(venue.kind)) return []
  const coinIndex = tokens.indexOf(coin.contract)
  const quoteIndex = tokens.indexOf(quote.contract)
  return parseReserveUpdates(venue.kind, events).flatMap((update) => {
    const reserveCoin = update.reserves[coinIndex] ?? 0n
    const reserveQuote = update.reserves[quoteIndex] ?? 0n
    if (reserveCoin <= 0n) return []
    const spot = spotPrice(reserveCoin, reserveQuote, coin.decimals, quote.decimals)
    return [{ t: update.time, ledger: update.ledger, spot }]
  })
}

/** Deviation from Reflector fair at every recorded pool price change. */
export function historyPoints(
  venue: Venue,
  tokens: readonly string[],
  events: readonly StoredEvent[],
  book: PriceBook,
): SeriesPoint[] {
  return spotHistory(venue, tokens, events).flatMap(({ t, ledger, spot }) => {
    const fair = fairAt(venue, book, seconds(t))
    if (fair === null) return []
    return [
      {
        t,
        ledger,
        spot: toNumber(spot, PRICE_DECIMALS),
        fair: toNumber(fair, PRICE_DECIMALS),
        deviation_bps: deviationBps(spot, fair),
      },
    ]
  })
}

/** Every coin/quote trade with its execution price and the pool state it left behind. */
export function tradePoints(
  venue: Venue,
  tokens: readonly string[],
  events: readonly StoredEvent[],
  book: PriceBook,
): TradePoint[] {
  const coin = TOKENS[venue.coin]
  const quote = TOKENS[venue.quote]
  const constantProduct = isConstantProduct(venue.kind)
  const coinIndex = tokens.indexOf(coin.contract)
  const quoteIndex = tokens.indexOf(quote.contract)
  return parseTrades(venue.kind, tokens, events).flatMap((trade) => {
    const market = toMarketTrade(trade, coin.contract, quote.contract)
    if (!market || market.coinAmount <= 0n) return []
    const at = seconds(trade.time)
    const fair = fairAt(venue, book, at)
    const price = spotPrice(market.coinAmount, market.quoteAmount, coin.decimals, quote.decimals)
    const reserves = constantProduct ? trade.reservesAfter : null
    const reserveCoin = reserves?.[coinIndex] ?? 0n
    const spotAfter =
      reserves && reserveCoin > 0n
        ? spotPrice(reserveCoin, reserves[quoteIndex] ?? 0n, coin.decimals, quote.decimals)
        : null
    const quoteUsd = usdAt(quote.usd, book, at)
    const coinUsd = usdAt(coin.usd, book, at)
    const notional = quoteUsd
      ? usdValue(market.quoteAmount, quote.decimals, quoteUsd)
      : coinUsd
        ? usdValue(market.coinAmount, coin.decimals, coinUsd)
        : null
    return [
      {
        t: trade.time,
        ledger: trade.ledger,
        tx: trade.txHash,
        side: market.side,
        coin_amount: toNumber(market.coinAmount, coin.decimals),
        quote_amount: toNumber(market.quoteAmount, quote.decimals),
        price: toNumber(price, PRICE_DECIMALS),
        price_deviation_bps: fair ? deviationBps(price, fair) : null,
        spot_after: spotAfter === null ? null : toNumber(spotAfter, PRICE_DECIMALS),
        deviation_bps_after: spotAfter !== null && fair ? deviationBps(spotAfter, fair) : null,
        notional_usd: notional === null ? null : round6(notional),
      },
    ]
  })
}
