import type { xdr } from '@stellar/stellar-sdk'
import type { VenueRef } from '@keel/keeper/browser'
import { addr, i128, list, struct, sym, u32, u64, variant } from './scval'

const BPS = 10_000
const WEEKEND_FACTOR = 2
const MAX_AGE_S = 900n
const QUOTE_DEPEG_BPS = 100

/** What an issuer chooses; every other mandate field is fixed or follows from these. */
export interface Rules {
  dailyCapQuote: bigint
  maxTradeQuote: bigint
  bandBps: number
  keeperShareBps: number
}

export interface MandateParts {
  treasury: string
  coin: string
  quote: string
  fxFeed: { oracle: string; symbol: string }
  quoteFeed: { oracle: string; symbol: string }
  venues: readonly VenueRef[]
}

/** The FX feed stands still on weekends, so the band widens there. */
export const weekendBand = (bandBps: number): number => bandBps * WEEKEND_FACTOR

/** At most 2% of the largest trade can go to one keeper call. */
export const keeperCap = (rules: Rules): bigint => rules.maxTradeQuote / 50n

/**
 * The largest keeper share that stays safe. Above it, a keeper could push the price to the edge
 * of the band and earn more from the repair than the pool fee costs.
 */
export const maxKeeperShare = (bandBps: number, poolFeeBps: number): number =>
  Math.floor((poolFeeBps * BPS) / weekendBand(bandBps))

/** Why these rules cannot be signed, or null when they can. */
export function rulesProblem(rules: Rules, poolFeeBps: number): string | null {
  if (rules.maxTradeQuote <= 0n || rules.dailyCapQuote <= 0n) return 'Enter an amount above zero.'
  if (rules.maxTradeQuote > rules.dailyCapQuote) {
    return 'One trade cannot be larger than the daily budget.'
  }
  if (rules.keeperShareBps > maxKeeperShare(rules.bandBps, poolFeeBps)) {
    return 'This reward is too high for the range you allow.'
  }
  return null
}

const feed = ({ oracle, symbol }: MandateParts['fxFeed']): xdr.ScVal =>
  struct({ oracle: addr(oracle), symbol: sym(symbol) })

const venue = (v: VenueRef): xdr.ScVal =>
  variant(v.kind === 'aquarius' ? 'AquariusCp' : 'Soroswap', addr(v.address))

export function mandateScVal(rules: Rules, parts: MandateParts): xdr.ScVal {
  return struct({
    treasury: addr(parts.treasury),
    coin: addr(parts.coin),
    quote: addr(parts.quote),
    fx_feed: feed(parts.fxFeed),
    quote_feed: feed(parts.quoteFeed),
    cross_feed: variant('Off'),
    max_age_s: u64(MAX_AGE_S),
    max_source_gap_bps: u32(0),
    quote_depeg_bps: u32(QUOTE_DEPEG_BPS),
    band_bps: u32(rules.bandBps),
    weekend_band_bps: u32(weekendBand(rules.bandBps)),
    max_trade_quote: i128(rules.maxTradeQuote),
    daily_cap_quote: i128(rules.dailyCapQuote),
    keeper_share_bps: u32(rules.keeperShareBps),
    keeper_cap_quote: i128(keeperCap(rules)),
    venues: list(parts.venues.map(venue)),
  })
}
