import { BPS, PRICE_UNIT } from './math.js'

export type VenueKind = 'aquarius' | 'soroswap'

/**
 * A constant-product venue. Both charge `ceil(in * fee / 10_000)` on the input; Aquarius keeps
 * half of that fee outside the reserves as a protocol fee, Soroswap leaves all of it in.
 */
export interface CpVenue {
  kind: VenueKind
  feeBps: bigint
}

export interface Reserves {
  coin: bigint
  quote: bigint
}

/** `buy` pays quote into the pool for coin; `sell` pays coin for quote. */
export type Side = 'buy' | 'sell'

export interface Swap {
  side: Side
  amountIn: bigint
  amountOut: bigint
  after: Reserves
}

/** Fair price in quote per coin scaled by 1e14, rounded down and up like the contract. */
export interface Fair {
  lo: bigint
  hi: bigint
}

export interface Band {
  buyLimit: bigint
  sellLimit: bigint
}

export interface Limits {
  /** Largest notional in quote units: the per-trade cap or what is left of the daily cap. */
  maxQuote: bigint
  quoteAvailable: bigint
  coinAvailable: bigint
}

const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b
const min = (...values: bigint[]): bigint => values.reduce((a, b) => (a < b ? a : b))

/** Floor of the square root, by Newton's method from above. */
export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new Error('square root of a negative number')
  if (n < 2n) return n
  let x = n
  let next = (x + 1n) / 2n
  while (next < x) {
    x = next
    next = (x + n / x) / 2n
  }
  return x
}

export const swapFee = (venue: CpVenue, amountIn: bigint): bigint =>
  ceilDiv(amountIn * venue.feeBps, BPS)

export function amountOut(
  venue: CpVenue,
  amountIn: bigint,
  reserveIn: bigint,
  reserveOut: bigint,
): bigint {
  const net = amountIn - swapFee(venue, amountIn)
  return (reserveOut * net) / (reserveIn + net)
}

const retained = (venue: CpVenue, amountIn: bigint): bigint =>
  venue.kind === 'aquarius' ? amountIn - swapFee(venue, amountIn) / 2n : amountIn

/** An exact-input swap with the venue's own rounding, and the reserves it leaves behind. */
export function swap(venue: CpVenue, reserves: Reserves, side: Side, amountIn: bigint): Swap {
  const [reserveIn, reserveOut] =
    side === 'buy' ? [reserves.quote, reserves.coin] : [reserves.coin, reserves.quote]
  const out = amountOut(venue, amountIn, reserveIn, reserveOut)
  const inAfter = reserveIn + retained(venue, amountIn)
  const outAfter = reserveOut - out
  const after =
    side === 'buy' ? { coin: outAfter, quote: inAfter } : { coin: inAfter, quote: outAfter }
  return { side, amountIn, amountOut: out, after }
}

/** Sign of `spot - price` with spot = quote / coin and price scaled by 1e14, without dividing. */
export function compareSpot(reserves: Reserves, price: bigint): number {
  const left = reserves.quote * PRICE_UNIT
  const right = price * reserves.coin
  return left === right ? 0 : left > right ? 1 : -1
}

export const spot = (reserves: Reserves): bigint => (reserves.quote * PRICE_UNIT) / reserves.coin

/** Signed distance of the spot from `fair` in bps, truncated toward zero like the contract. */
export function deviationBps(reserves: Reserves, fair: bigint): bigint {
  const atFair = fair * reserves.coin
  return ((reserves.quote * PRICE_UNIT - atFair) * BPS) / atFair
}

export function band(fair: Fair, bandBps: bigint): Band {
  return {
    buyLimit: (fair.lo * (BPS - bandBps)) / BPS,
    sellLimit: ceilDiv(fair.hi * (BPS + bandBps), BPS),
  }
}

/** The contract's side rule: buy only below the band, sell only above it. */
export const sideAllowed = (reserves: Reserves, limits: Band, side: Side): boolean =>
  side === 'buy'
    ? compareSpot(reserves, limits.buyLimit) < 0
    : compareSpot(reserves, limits.sellLimit) > 0

/** The contract's overshoot rule: the pool may land on fair but not cross it. */
export const crossesFair = (after: Reserves, fair: Fair, side: Side): boolean =>
  side === 'buy' ? compareSpot(after, fair.lo) > 0 : compareSpot(after, fair.hi) < 0

/** The contract's execution rule: the average price, fees included, is at or inside the band. */
export const executesInsideBand = (trade: Swap, limits: Band): boolean =>
  trade.side === 'buy'
    ? trade.amountIn * PRICE_UNIT <= limits.buyLimit * trade.amountOut
    : trade.amountOut * PRICE_UNIT >= limits.sellLimit * trade.amountIn

/** Trade size in quote units; a sell is valued at fair, rounded up. */
export const notional = (side: Side, amountIn: bigint, fair: Fair): bigint =>
  side === 'buy' ? amountIn : ceilDiv(amountIn * fair.hi, PRICE_UNIT)

/** Edge in quote units at fair and the keeper's bounty in the asset received, as the contract pays. */
export function payout(
  trade: Swap,
  fair: Fair,
  shareBps: bigint,
  capQuote: bigint,
): { edge: bigint; bounty: bigint } {
  const edge =
    trade.side === 'buy'
      ? (trade.amountOut * fair.lo) / PRICE_UNIT - trade.amountIn
      : trade.amountOut - ceilDiv(trade.amountIn * fair.hi, PRICE_UNIT)
  const bountyQuote = min((edge * shareBps) / BPS, capQuote)
  const bounty = trade.side === 'buy' ? (bountyQuote * PRICE_UNIT) / fair.hi : bountyQuote
  return { edge, bounty }
}

/**
 * Closed-form input that moves the spot to `target`, before integer rounding. With r the input
 * reserve, u the share of the input that prices the swap and v the share that stays in the
 * reserves, the post-trade spot reaches the target when (r + a*u)(r + a*v) = K.
 */
export function estimateInput(venue: CpVenue, reserves: Reserves, target: bigint): bigint {
  const scale = 2n * BPS
  const u = 2n * (BPS - venue.feeBps)
  const v = venue.kind === 'aquarius' ? 2n * BPS - venue.feeBps : scale
  const selling = compareSpot(reserves, target) > 0
  const r = selling ? reserves.coin : reserves.quote
  const [kNum, kDen] = selling
    ? [reserves.coin * reserves.quote * PRICE_UNIT, target]
    : [reserves.coin * reserves.quote * target, PRICE_UNIT]
  const root = isqrt((r * r * (u - v) * (u - v) * kDen + 4n * u * v * kNum) / kDen)
  const estimate = (scale * (root - r * (u + v))) / (2n * u * v)
  return estimate > 0n ? estimate : 0n
}

/** Smallest positive n with `holds(n)`, for a predicate that stays true once it turns true. */
function smallestFrom(guess: bigint, holds: (n: bigint) => boolean): bigint {
  const start = guess < 1n ? 1n : guess
  let low = 0n
  let high = start
  if (holds(start)) {
    for (let step = 1n; start - step >= 1n; step *= 2n) {
      if (!holds(start - step)) {
        low = start - step
        break
      }
      high = start - step
    }
  } else {
    low = start
    for (let step = 1n; ; step *= 2n) {
      if (holds(start + step)) {
        high = start + step
        break
      }
      low = start + step
    }
  }
  while (high - low > 1n) {
    const mid = (low + high) / 2n
    if (holds(mid)) high = mid
    else low = mid
  }
  return high
}

/** Largest n in [1, bound] with `holds(n)`, for a predicate that stays false once it turns false. */
function largestUpTo(bound: bigint, holds: (n: bigint) => boolean): bigint | undefined {
  if (bound < 1n) return undefined
  if (holds(bound)) return bound
  let high = bound
  let low = 0n
  for (let step = 1n; bound - step >= 1n; step *= 2n) {
    if (holds(bound - step)) {
      low = bound - step
      break
    }
    high = bound - step
  }
  if (low === 0n) return undefined
  while (high - low > 1n) {
    const mid = (low + high) / 2n
    if (holds(mid)) low = mid
    else high = mid
  }
  return low
}

/**
 * The smallest exact-input swap that moves the spot to `target` or past it, starting from the
 * closed-form estimate and settling with the venue's exact rounding. Undefined at the target.
 */
export function tradeToSpot(venue: CpVenue, reserves: Reserves, target: bigint): Swap | undefined {
  const position = compareSpot(reserves, target)
  if (position === 0) return undefined
  const side: Side = position > 0 ? 'sell' : 'buy'
  const reached = (amountIn: bigint): boolean => {
    const after = swap(venue, reserves, side, amountIn).after
    return side === 'sell' ? compareSpot(after, target) <= 0 : compareSpot(after, target) >= 0
  }
  const amountIn = smallestFrom(estimateInput(venue, reserves, target), reached)
  return swap(venue, reserves, side, amountIn)
}

/** Price `bps` away from fair: below rounds down, above rounds up. */
export function offFair(fairLo: bigint, bps: bigint, direction: 'below' | 'above'): bigint {
  return direction === 'below' ? (fairLo * (BPS - bps)) / BPS : ceilDiv(fairLo * (BPS + bps), BPS)
}

/**
 * The input at which the marginal price, fee included, equals fair: past it the treasury would
 * pay more than fair for the next unit, so this is where the edge peaks.
 */
function marginalAtFair(venue: CpVenue, reserves: Reserves, fair: Fair, side: Side): bigint {
  const keep = BPS - venue.feeBps
  const { coin, quote } = reserves
  const [root, reserveIn] =
    side === 'buy'
      ? [isqrt((fair.lo * keep * coin * quote) / (PRICE_UNIT * BPS)), quote]
      : [isqrt((keep * coin * quote * PRICE_UNIT) / (fair.hi * BPS)), coin]
  return ((root - reserveIn) * BPS) / keep
}

/** Closed-form bound of the execution rule: the average price reaches the band edge here. */
function executionBound(venue: CpVenue, reserves: Reserves, limits: Band, side: Side): bigint {
  const keep = BPS - venue.feeBps
  return side === 'buy'
    ? (limits.buyLimit * reserves.coin) / PRICE_UNIT - ceilDiv(reserves.quote * BPS, keep)
    : (reserves.quote * PRICE_UNIT) / limits.sellLimit - ceilDiv(reserves.coin * BPS, keep)
}

/**
 * The keeper's trade for a pool outside the band: sized in closed form so the marginal price,
 * fee included, lands at fair, clipped by the caps, the balances and the execution bound, then
 * settled against the contract's exact rules. Undefined when no accepted trade exists.
 */
export function keeperTrade(
  venue: CpVenue,
  reserves: Reserves,
  fair: Fair,
  bandBps: bigint,
  limits: Limits,
): Swap | undefined {
  const edges = band(fair, bandBps)
  const side: Side | undefined = sideAllowed(reserves, edges, 'buy')
    ? 'buy'
    : sideAllowed(reserves, edges, 'sell')
      ? 'sell'
      : undefined
  if (!side) return undefined
  const capIn =
    side === 'buy'
      ? min(limits.maxQuote, limits.quoteAvailable)
      : min((limits.maxQuote * PRICE_UNIT) / fair.hi, limits.coinAvailable)
  const bound = min(
    marginalAtFair(venue, reserves, fair, side),
    executionBound(venue, reserves, edges, side),
    capIn,
  )
  const accepted = (amountIn: bigint): boolean => {
    const trade = swap(venue, reserves, side, amountIn)
    return (
      trade.amountOut > 0n &&
      !crossesFair(trade.after, fair, side) &&
      executesInsideBand(trade, edges) &&
      notional(side, amountIn, fair) <= limits.maxQuote
    )
  }
  const amountIn = largestUpTo(bound, accepted)
  return amountIn === undefined ? undefined : swap(venue, reserves, side, amountIn)
}
