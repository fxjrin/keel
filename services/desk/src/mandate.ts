import { type CpModel, type CpReserves, swapExactIn } from './cp.js'
import { PRICE_SCALE, amountToFair, isFxWeekend } from './math.js'

export const BPS = 10_000n
const P = PRICE_SCALE

/** The mandate fields the keel contract checks on every rebalance; amounts in raw quote units. */
export interface MandateRules {
  bandBps: number
  weekendBandBps: number
  maxTradeQuote: bigint
  dailyCapQuote: bigint
  keeperShareBps: number
  keeperCapQuote: bigint
  maxAgeS: number
  /** Largest gap of the quote's USD price from 1.0; null turns the check off. */
  quoteDepegBps: number | null
  /** Largest gap between the FX price and the cross feed; null when the venue has no cross feed. */
  maxSourceGapBps: number | null
}

/** Fair price in quote per coin, scaled by P: buy-side checks use `lo`, sell-side checks `hi`. */
export interface Fair {
  lo: bigint
  hi: bigint
}

/** Band prices scaled by P: buys must execute at or below `lower`, sells at or above `upper`. */
export interface Band {
  lower: bigint
  upper: bigint
}

/** `buy`: the treasury pays quote for coin; `sell`: it pays coin for quote. */
export type Side = 'buy' | 'sell'

export type Position = 'below' | 'above' | 'inside'

const ceilDiv = (numerator: bigint, denominator: bigint): bigint =>
  (numerator + denominator - 1n) / denominator

export function fairBounds(coinUsd: bigint, quoteUsd: bigint): Fair {
  return { lo: (coinUsd * P) / quoteUsd, hi: ceilDiv(coinUsd * P, quoteUsd) }
}

export const activeBandBps = (rules: MandateRules, t: number): number =>
  isFxWeekend(new Date(t * 1000)) ? rules.weekendBandBps : rules.bandBps

export function bandPrices(fair: Fair, bandBps: number): Band {
  const band = BigInt(bandBps)
  return { lower: (fair.lo * (BPS - band)) / BPS, upper: ceilDiv(fair.hi * (BPS + band), BPS) }
}

/** Where the reserve-ratio spot sits against the band, compared without dividing. */
export function position(reserves: CpReserves, band: Band): Position {
  if (reserves.quote * P < band.lower * reserves.coin) return 'below'
  if (reserves.quote * P > band.upper * reserves.coin) return 'above'
  return 'inside'
}

/** Value received at fair minus value paid, in quote units, rounded against the keeper. */
export function edgeOf(side: Side, amountIn: bigint, amountOut: bigint, fair: Fair): bigint {
  return side === 'buy'
    ? (amountOut * fair.lo) / P - amountIn
    : amountOut - ceilDiv(amountIn * fair.hi, P)
}

export interface Bounty {
  /** The keeper's share of the edge in quote units, after the cap. */
  quote: bigint
  /** The same bounty in the asset the treasury received: coin for a buy, quote for a sell. */
  paid: bigint
}

export function bountyOf(side: Side, edge: bigint, fair: Fair, rules: MandateRules): Bounty {
  const share = (edge * BigInt(rules.keeperShareBps)) / BPS
  const quote = share < rules.keeperCapQuote ? share : rules.keeperCapQuote
  return { quote, paid: side === 'sell' ? quote : (quote * P) / fair.hi }
}

/** Trade size in quote units, as the per-trade and daily caps count it. */
export const notionalOf = (side: Side, amountIn: bigint, fair: Fair): bigint =>
  side === 'buy' ? amountIn : ceilDiv(amountIn * fair.hi, P)

/** The contract's post-trade rules: no move past fair, and an average price at or inside the band. */
export function accepts(
  side: Side,
  after: CpReserves,
  amountIn: bigint,
  amountOut: bigint,
  fair: Fair,
  band: Band,
): boolean {
  if (amountOut <= 0n) return false
  return side === 'buy'
    ? after.quote * P <= fair.lo * after.coin && amountIn * P <= band.lower * amountOut
    : after.quote * P >= fair.hi * after.coin && amountOut * P >= band.upper * amountIn
}

export type SizeLimit = 'fair' | 'band_price' | 'budget'

export interface Sizing {
  side: Side
  amountIn: bigint
  /** Which bound set the size: the marginal price reaching fair, the band price or the caps. */
  limitedBy: SizeLimit
}

interface Candidate {
  amount: number
  limitedBy: SizeLimit
}

const smallest = (candidates: readonly Candidate[]): Candidate =>
  candidates.reduce((best, c) => (c.amount < best.amount ? c : best))

/**
 * Closed-form keeper size for a constant-product pool: the input that brings the marginal price,
 * fee included, to fair, clipped where the average price reaches the band and by the quote budget.
 * Only the swapped part of the input moves the price, so a buy may spend at most
 * L * r_coin - r_quote / (1 - fee) and a sell at most r_quote / U - r_coin / (1 - fee).
 */
function closedForm(
  model: CpModel,
  reserves: CpReserves,
  side: Side,
  fair: Fair,
  band: Band,
  budgetQuote: bigint,
): Candidate {
  const gamma = 1 - model.feeBps / 10_000
  const rc = Number(reserves.coin)
  const rq = Number(reserves.quote)
  const pool = {
    reserveCoin: rc,
    reserveQuote: rq,
    feeBps: model.feeBps,
    protocolShareBps: model.kind === 'soroswap' ? 0 : model.protocolShareBps,
  }
  const scale = Number(P)
  if (side === 'buy') {
    const target = amountToFair(pool, (Number(fair.lo) / scale) * gamma)
    return smallest([
      { amount: target.side === 'buy' ? target.amountIn : 0, limitedBy: 'fair' },
      { amount: (Number(band.lower) / scale) * rc - rq / gamma, limitedBy: 'band_price' },
      { amount: Number(budgetQuote), limitedBy: 'budget' },
    ])
  }
  const target = amountToFair(pool, Number(fair.hi) / scale / gamma)
  return smallest([
    { amount: target.side === 'sell' ? target.amountIn : 0, limitedBy: 'fair' },
    { amount: rq / (Number(band.upper) / scale) - rc / gamma, limitedBy: 'band_price' },
    { amount: Number((budgetQuote * P) / fair.hi), limitedBy: 'budget' },
  ])
}

/**
 * The rebalance a keeper submits for a pool outside the band, or null when no size passes the
 * contract's rules. The closed form is checked against the exact pool math and shrunk by bisection
 * when rounding would make the contract refuse it.
 */
export function sizeRebalance(
  model: CpModel,
  reserves: CpReserves,
  fair: Fair,
  band: Band,
  budgetQuote: bigint,
): Sizing | null {
  const where = position(reserves, band)
  if (where === 'inside' || budgetQuote <= 0n) return null
  const side: Side = where === 'below' ? 'buy' : 'sell'
  const candidate = closedForm(model, reserves, side, fair, band, budgetQuote)
  const ceiling = BigInt(Math.max(0, Math.floor(candidate.amount)))
  const valid = (amountIn: bigint): boolean => {
    const swap = swapExactIn(model, reserves, side === 'sell', amountIn)
    return (
      notionalOf(side, amountIn, fair) <= budgetQuote &&
      accepts(side, swap.after, amountIn, swap.amountOut, fair, band)
    )
  }
  if (ceiling <= 0n) return null
  if (valid(ceiling)) return { side, amountIn: ceiling, limitedBy: candidate.limitedBy }
  let low = 0n
  let high = ceiling
  while (high - low > 1n) {
    const mid = (low + high) / 2n
    if (valid(mid)) low = mid
    else high = mid
  }
  return low > 0n ? { side, amountIn: low, limitedBy: candidate.limitedBy } : null
}
