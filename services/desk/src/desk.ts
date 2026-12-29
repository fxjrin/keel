import type { TopOfBook } from './horizon.js'
import {
  PRICE_DECIMALS,
  amountToFair,
  deviationBps,
  fairPrice,
  isFxWeekend,
  spotPrice,
  toNumber,
} from './math.js'
import type { OraclePrice } from './reads.js'
import { fixedUsdPrice } from './valuation.js'
import { type Feed, TOKENS, type UsdSource, type Venue, isConstantProduct } from './venues.js'

export type LivePrices = Readonly<Record<Feed, Readonly<Record<string, OraclePrice | null>>>>

/** What one sampler pass read for a venue. */
export interface VenueReading {
  ledger: number
  at: Date
  feeBps: number
  protocolShareBps: number
  /** Constant-product reserves in raw token units. */
  reserves: { coin: bigint; quote: bigint } | null
  /** Pool mid price in quote per coin (14 decimals) for venues priced by quotes. */
  quotedMid: bigint | null
  sdex: TopOfBook | null
}

export interface DeskRow {
  venue_id: string
  venue: string
  venue_kind: Venue['kind']
  pool: string
  coin: string
  coin_issuer: string | null
  coin_domain: string | null
  quote: string
  fee_bps: number
  /** Quote per coin from Reflector: coin currency FX price over the quote's USD price. */
  fair: number | null
  spot: number | null
  deviation_bps: number | null
  fair_e14: string | null
  spot_e14: string | null
  reserves: { coin: number; quote: number } | null
  tvl_usd: number | null
  /** USD value of the single trade that moves a constant-product pool's spot onto fair. */
  dollars_to_fair: number | null
  side_to_fair: 'buy' | 'sell' | 'none' | null
  /** Gap of a second Reflector price for the coin (CEX EURC) from its FX price, in bps. */
  source_gap_bps: number | null
  oracle_age_s: number | null
  weekend: boolean
  sdex: {
    bid: number | null
    ask: number | null
    mid: number | null
    spread_bps: number | null
    deviation_bps: number | null
  } | null
  trades_7d: number
  last_trade_at: string | null
  last_ledger: number
  updated_at: string
  notes: string[]
}

function livePrice(source: UsdSource, prices: LivePrices): OraclePrice | null {
  if (source === null) return null
  // A fixed price has no round time, so it never makes the oracle look stale.
  if ('fixedUsd' in source) return { price: fixedUsdPrice(source.fixedUsd), timestamp: Number.NaN }
  return prices[source.feed][source.symbol] ?? null
}

/** Fair price from the live oracle reads, in quote per coin with 14 decimals. */
export function liveFair(venue: Venue, prices: LivePrices): bigint | null {
  const coinUsd = livePrice(TOKENS[venue.coin].usd, prices)
  const quoteUsd = livePrice(TOKENS[venue.quote].usd, prices)
  return coinUsd && quoteUsd ? fairPrice(coinUsd.price, quoteUsd.price) : null
}

const round2 = (value: number): number => Math.round(value * 100) / 100

function notesFor(venue: Venue): string[] {
  const coin = TOKENS[venue.coin]
  const quote = TOKENS[venue.quote]
  return [
    ...(quote.usd === null
      ? [`${quote.code} has no Reflector price, so the row has no fair price`]
      : []),
    ...(quote.usd && 'fixedUsd' in quote.usd ? [`${quote.code}: ${quote.usd.note}`] : []),
    ...(isConstantProduct(venue.kind)
      ? []
      : ['not constant product: spot is a two-sided quote mid']),
    ...(coin.homeDomain === 'mirrasets.com' ? ['GBPC is a mirror asset (mirrasets.com)'] : []),
  ]
}

// Beyond a 10% spread the midpoint of the book says nothing about where the coin trades.
const MAX_SDEX_SPREAD_BPS = 1_000

function sdexView(sdex: TopOfBook | null, fair: bigint | null): DeskRow['sdex'] {
  if (!sdex) return null
  const mid = sdex.bid !== null && sdex.ask !== null ? Math.sqrt(sdex.bid * sdex.ask) : null
  const spread =
    mid !== null && sdex.bid !== null && sdex.ask !== null
      ? round2(((sdex.ask - sdex.bid) / mid) * 10_000)
      : null
  const fairNumber = fair === null ? null : toNumber(fair, PRICE_DECIMALS)
  const usable =
    mid !== null && fairNumber !== null && spread !== null && spread <= MAX_SDEX_SPREAD_BPS
  return {
    bid: sdex.bid,
    ask: sdex.ask,
    mid,
    spread_bps: spread,
    deviation_bps: usable ? round2(((mid - fairNumber) / fairNumber) * 10_000) : null,
  }
}

export interface TradeStats {
  trades7d: number
  lastTradeAt: string | null
}

/** One desk row: the venue's spot against the Reflector fair price, with the size to close the gap. */
export function buildRow(
  venue: Venue,
  reading: VenueReading,
  prices: LivePrices,
  stats: TradeStats,
): DeskRow {
  const coin = TOKENS[venue.coin]
  const quote = TOKENS[venue.quote]
  const coinUsd = livePrice(coin.usd, prices)
  const quoteUsd = livePrice(quote.usd, prices)
  const fair = coinUsd && quoteUsd ? fairPrice(coinUsd.price, quoteUsd.price) : null
  const spot = reading.reserves
    ? reading.reserves.coin > 0n
      ? spotPrice(reading.reserves.coin, reading.reserves.quote, coin.decimals, quote.decimals)
      : null
    : reading.quotedMid
  const reserves = reading.reserves
    ? {
        coin: toNumber(reading.reserves.coin, coin.decimals),
        quote: toNumber(reading.reserves.quote, quote.decimals),
      }
    : null
  const toFair =
    reserves && fair !== null
      ? amountToFair(
          {
            reserveCoin: reserves.coin,
            reserveQuote: reserves.quote,
            feeBps: reading.feeBps,
            protocolShareBps: reading.protocolShareBps,
          },
          toNumber(fair, PRICE_DECIMALS),
        )
      : null
  const inputUsd = toFair?.side === 'buy' ? quoteUsd : coinUsd
  const nowSeconds = Math.floor(reading.at.getTime() / 1000)
  const timestamps = [coinUsd, quoteUsd]
    .map((p) => p?.timestamp)
    .filter((t): t is number => t !== undefined && Number.isFinite(t))
  const cross = venue.cross ? (prices[venue.cross.feed][venue.cross.symbol] ?? null) : null
  return {
    venue_id: venue.id,
    venue: venue.label,
    venue_kind: venue.kind,
    pool: venue.contract,
    coin: coin.code,
    coin_issuer: coin.issuer,
    coin_domain: coin.homeDomain,
    quote: quote.code,
    fee_bps: reading.feeBps,
    fair: fair === null ? null : toNumber(fair, PRICE_DECIMALS),
    spot: spot === null ? null : toNumber(spot, PRICE_DECIMALS),
    deviation_bps: fair !== null && spot !== null ? deviationBps(spot, fair) : null,
    fair_e14: fair === null ? null : fair.toString(),
    spot_e14: spot === null ? null : spot.toString(),
    reserves,
    tvl_usd:
      reserves && coinUsd && quoteUsd
        ? round2(
            reserves.coin * toNumber(coinUsd.price, PRICE_DECIMALS) +
              reserves.quote * toNumber(quoteUsd.price, PRICE_DECIMALS),
          )
        : null,
    dollars_to_fair:
      toFair && inputUsd
        ? round2(toFair.amountIn * toNumber(inputUsd.price, PRICE_DECIMALS))
        : null,
    side_to_fair: toFair?.side ?? null,
    source_gap_bps: cross && coinUsd ? deviationBps(cross.price, coinUsd.price) : null,
    oracle_age_s: timestamps.length > 0 ? nowSeconds - Math.min(...timestamps) : null,
    weekend: isFxWeekend(reading.at),
    sdex: sdexView(reading.sdex, fair),
    trades_7d: stats.trades7d,
    last_trade_at: stats.lastTradeAt,
    last_ledger: reading.ledger,
    updated_at: reading.at.toISOString(),
    notes: notesFor(venue),
  }
}
