import { BPS, PRICE_SCALE, isqrt, mulDivCeil, mulDivFloor } from './fixed.js'
import { type Band, type Fair, type Reserves, type Side, bandPrices, sideOf } from './price.js'
import { type MandateTerms, type Receipt, simulateRebalance } from './rules.js'
import { type VenueModel, trade, venueFeeBps } from './venue.js'

/**
 * One venue as `status()` and `state()` describe it. `available` is the treasury's balance or
 * allowance of the input token, whichever is lower; leave it out to size without inventory.
 */
export interface PlanInput {
  venue: VenueModel
  reserves: Reserves
  fair: Fair
  bandBps: bigint
  terms: MandateTerms
  spentToday: bigint
  available?: bigint
}

/** The rule that set the size: `fair` means the trade went as far as it still earns. */
export type Limit = 'fair' | 'execution' | 'trade-cap' | 'daily-cap' | 'inventory'

export interface TradePlan extends Receipt {
  kind: 'trade'
  side: Side
  /** The exact venue output, passed to `rebalance` as `min_out`. */
  minOut: bigint
  limit: Limit
}

export type Plan =
  TradePlan | { kind: 'skip'; reason: 'inside-band' } | { kind: 'skip'; reason: Limit; side: Side }

// Share of the input left in the reserves over 2 * BPS, and share that reaches the curve over BPS
const keptOver2Bps = (venue: VenueModel): bigint =>
  venue.kind === 'soroswap' ? 2n * BPS : 2n * BPS - venue.feeBps
const swappedOverBps = (venue: VenueModel): bigint => BPS - venueFeeBps(venue)

/** Positive root of a*d^2 + b*d + c = 0 for c < 0, in the cancellation-free form; 0 otherwise. */
function positiveRoot(a: bigint, b: bigint, c: bigint): bigint {
  if (c >= 0n) return 0n
  return (-2n * c) / (b + isqrt(b * b - 4n * a * c))
}

/**
 * Closed form for the input that moves the reserve ratio to `target`. With k and w the kept and
 * swapped shares of the input, a buy solves (rq + k*d)(rq + w*d) = target * rc * rq and a sell
 * solves (rc + k*d)(rc + w*d) = rq * rc / target.
 */
function inputToPriceEstimate(venue: VenueModel, r: Reserves, side: Side, target: bigint): bigint {
  const k = keptOver2Bps(venue)
  const w = swappedOverBps(venue)
  if (side === 'buy') {
    return positiveRoot(
      PRICE_SCALE * k * w,
      PRICE_SCALE * r.quote * BPS * (k + 2n * w),
      2n * BPS * BPS * r.quote * (PRICE_SCALE * r.quote - target * r.coin),
    )
  }
  return positiveRoot(
    target * k * w,
    target * r.coin * BPS * (k + 2n * w),
    2n * BPS * BPS * r.coin * (target * r.coin - PRICE_SCALE * r.quote),
  )
}

/**
 * Closed form for the largest input whose average price, fee included, meets the band edge:
 * a buy needs d <= L * rc - rq / w, a sell d <= rq / U - rc / w.
 */
function executionEstimate(venue: VenueModel, r: Reserves, side: Side, band: Band): bigint {
  const w = swappedOverBps(venue)
  const estimate =
    side === 'buy'
      ? (band.buyLimit * r.coin * w - r.quote * BPS * PRICE_SCALE) / (PRICE_SCALE * w)
      : (r.quote * PRICE_SCALE * w - r.coin * BPS * band.sellLimit) / (band.sellLimit * w)
  return estimate > 0n ? estimate : 0n
}

/**
 * Largest d with `ok(d)`, searched from a close estimate: gallop away from it until the answer
 * is bracketed, then bisect. `ok(0)` counts as true, so the result is 0 when nothing passes.
 */
function largestFrom(estimate: bigint, ok: (d: bigint) => boolean): bigint {
  const start = estimate > 0n ? estimate : 1n
  let lo = 0n
  let hi = start
  if (ok(start)) {
    lo = start
    for (let step = 1n; ; step *= 2n) {
      if (!ok(lo + step)) {
        hi = lo + step
        break
      }
      lo += step
    }
  } else {
    for (let step = 1n; hi - step > 0n; step *= 2n) {
      if (ok(hi - step)) {
        lo = hi - step
        break
      }
      hi -= step
    }
  }
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n
    if (ok(mid)) lo = mid
    else hi = mid
  }
  return lo
}

/**
 * Largest input whose post-trade reserve ratio stays on the near side of `target`: at or below it
 * for a buy, at or above it for a sell. Exact for the venue's integer math.
 */
export function sizeToPrice(
  venue: VenueModel,
  reserves: Reserves,
  side: Side,
  target: bigint,
): bigint {
  const near = (d: bigint): boolean => {
    const { after } = trade(venue, reserves, side, d)
    const spot = after.quote * PRICE_SCALE
    return side === 'buy' ? spot <= target * after.coin : spot >= target * after.coin
  }
  return largestFrom(inputToPriceEstimate(venue, reserves, side, target), near)
}

function executionLimit(venue: VenueModel, reserves: Reserves, side: Side, band: Band): bigint {
  const withinBand = (d: bigint): boolean => {
    const { out } = trade(venue, reserves, side, d)
    return side === 'buy'
      ? out > 0n && d * PRICE_SCALE <= band.buyLimit * out
      : out * PRICE_SCALE >= band.sellLimit * d
  }
  return largestFrom(executionEstimate(venue, reserves, side, band), withinBand)
}

/** Largest input whose notional at fair stays within `quote`. */
function inputForQuote(side: Side, quote: bigint, fair: Fair): bigint {
  if (quote <= 0n) return 0n
  return side === 'buy' ? quote : mulDivFloor(quote, PRICE_SCALE, fair.hi)
}

/**
 * Spot at which the next unit stops earning: the marginal price with the fee lands on fair, so a
 * buy stops at fair * (1 - fee) and a sell at fair / (1 - fee).
 */
function edgeTarget(fair: Fair, side: Side, feeBps: bigint): bigint {
  return side === 'buy'
    ? mulDivFloor(fair.lo, BPS - feeBps, BPS)
    : mulDivCeil(fair.hi, BPS, BPS - feeBps)
}

/**
 * Sizes the rebalance for one venue: the largest trade that still earns at the margin, clipped by
 * the execution rule, the per-trade cap, the daily cap left and the inventory, and checked against
 * every rule the contract applies.
 */
export function planRebalance(input: PlanInput): Plan {
  const { venue, reserves, fair, terms } = input
  const band = bandPrices(fair, input.bandBps)
  const side = sideOf(reserves, band)
  if (!side) return { kind: 'skip', reason: 'inside-band' }

  const target = edgeTarget(fair, side, venueFeeBps(venue))
  const limits: readonly (readonly [Limit, bigint])[] = [
    ['fair', sizeToPrice(venue, reserves, side, target)],
    ['execution', executionLimit(venue, reserves, side, band)],
    ['trade-cap', inputForQuote(side, terms.maxTradeQuote, fair)],
    ['daily-cap', inputForQuote(side, terms.dailyCapQuote - input.spentToday, fair)],
    ...(input.available === undefined ? [] : [['inventory', input.available] as const]),
  ]
  const [limit, size] = limits.reduce((least, entry) => (entry[1] < least[1] ? entry : least))

  // integer rounding can fail a size right at a boundary, so step down to one the contract takes
  for (let amountIn = size; amountIn > 0n; amountIn--) {
    const minOut = trade(venue, reserves, side, amountIn).out
    const result = simulateRebalance({ ...input, side, amountIn, minOut })
    if (result.ok) return { kind: 'trade', side, minOut, limit, ...result.receipt }
  }
  return { kind: 'skip', reason: limit, side }
}
