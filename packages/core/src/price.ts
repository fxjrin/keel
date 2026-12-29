import { BPS, PRICE_SCALE, mulDivCeil, mulDivFloor } from './fixed.js'

/** Fair price in quote per coin at 14 decimals, rounded down (`lo`) and up (`hi`). */
export interface Fair {
  lo: bigint
  hi: bigint
}

/** Band edges at 14 decimals: buys need a spot below `buyLimit`, sells a spot above `sellLimit`. */
export interface Band {
  buyLimit: bigint
  sellLimit: bigint
}

/** Venue reserves in raw token units. */
export interface Reserves {
  coin: bigint
  quote: bigint
}

/** `buy`: the treasury pays quote for coin. `sell`: the treasury pays coin for quote. */
export type Side = 'buy' | 'sell'

const DAY_S = 86_400
const WEEK_S = 7 * DAY_S
// Unix time 0 was a Thursday, so each epoch-aligned week reaches Friday 21:00 UTC after 1 d 21 h
const WEEKEND_START_S = DAY_S + 21 * 3_600
// to Sunday 23:00 UTC: FX reopens at 22:00 UTC in winter, plus an hour for the feed to catch up
const WEEKEND_LEN_S = 2 * DAY_S + 2 * 3_600

/** Fair price from the coin's FX price and the quote's USD price, both at 14 decimals. */
export function fairPrice(fxPrice: bigint, quotePrice: bigint): Fair {
  if (fxPrice <= 0n || quotePrice <= 0n) throw new RangeError('oracle prices must be positive')
  return {
    lo: mulDivFloor(fxPrice, PRICE_SCALE, quotePrice),
    hi: mulDivCeil(fxPrice, PRICE_SCALE, quotePrice),
  }
}

/** Reserve-ratio spot price at 14 decimals, rounded down, as `status()` reports it. */
export function spotPrice(reserves: Reserves): bigint {
  return mulDivFloor(reserves.quote, PRICE_SCALE, reserves.coin)
}

/** Signed distance of the reserve ratio from `fair` in bps, truncated toward zero. */
export function deviationBps(reserves: Reserves, fair: bigint): bigint {
  const atFair = fair * reserves.coin
  return ((reserves.quote * PRICE_SCALE - atFair) * BPS) / atFair
}

/** True from Friday 21:00:00 UTC up to, not including, Sunday 23:00:00 UTC. */
export function isWeekend(timestampS: number): boolean {
  return ((timestampS % WEEK_S) + WEEK_S - WEEKEND_START_S) % WEEK_S < WEEKEND_LEN_S
}

export function activeBandBps(timestampS: number, bandBps: bigint, weekendBandBps: bigint): bigint {
  return isWeekend(timestampS) ? weekendBandBps : bandBps
}

export function bandPrices(fair: Fair, bandBps: bigint): Band {
  return {
    buyLimit: mulDivFloor(fair.lo, BPS - bandBps, BPS),
    sellLimit: mulDivCeil(fair.hi, BPS + bandBps, BPS),
  }
}

/** The side a rebalance may take, or undefined while the spot is inside the band (edges included). */
export function sideOf(reserves: Reserves, band: Band): Side | undefined {
  const spot = reserves.quote * PRICE_SCALE
  if (spot < band.buyLimit * reserves.coin) return 'buy'
  if (spot > band.sellLimit * reserves.coin) return 'sell'
  return undefined
}
