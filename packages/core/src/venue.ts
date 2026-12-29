import { BPS, mulDivCeil } from './fixed.js'
import type { Reserves, Side } from './price.js'

/**
 * A constant-product venue. Soroswap pairs charge 0.30% and keep the whole input in the reserves;
 * Aquarius pools charge `feeBps` and keep half of the fee outside the reserves.
 */
export type VenueModel = { kind: 'soroswap' } | { kind: 'aquarius'; feeBps: bigint }

export const SOROSWAP_FEE_BPS = 30n

/** Output and reserves after a swap, as the venue's own contract computes them. */
export interface Trade {
  out: bigint
  after: Reserves
}

export function venueFeeBps(venue: VenueModel): bigint {
  return venue.kind === 'soroswap' ? SOROSWAP_FEE_BPS : venue.feeBps
}

/**
 * Largest output the venue pays for `amountIn`: the fee is rounded up on the input and the output
 * rounded down, as Soroswap's `get_amount_out` and the Aquarius pool `swap` compute it.
 */
export function amountOut(
  venue: VenueModel,
  reserveIn: bigint,
  reserveOut: bigint,
  amountIn: bigint,
): bigint {
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) return 0n
  const net = amountIn - mulDivCeil(amountIn, venueFeeBps(venue), BPS)
  return (reserveOut * net) / (reserveIn + net)
}

const inOut = (reserves: Reserves, side: Side): readonly [bigint, bigint] =>
  side === 'buy' ? [reserves.quote, reserves.coin] : [reserves.coin, reserves.quote]

/** Swap of `amountIn` that takes the venue's full output. */
export function trade(venue: VenueModel, reserves: Reserves, side: Side, amountIn: bigint): Trade {
  const [reserveIn, reserveOut] = inOut(reserves, side)
  const out = amountOut(venue, reserveIn, reserveOut, amountIn)
  // Aquarius moves half of its fee out of the reserves as a protocol fee
  const kept =
    venue.kind === 'soroswap' ? amountIn : amountIn - mulDivCeil(amountIn, venue.feeBps, BPS) / 2n
  const inAfter = reserveIn + kept
  const outAfter = reserveOut - out
  return {
    out,
    after: side === 'buy' ? { coin: outAfter, quote: inAfter } : { coin: inAfter, quote: outAfter },
  }
}

/**
 * Swap of `amountIn` with `minOut` as a floor, as keel runs it: both venues pay their full
 * output, and the swap is refused when that output is below `minOut`.
 */
export function fill(
  venue: VenueModel,
  reserves: Reserves,
  side: Side,
  amountIn: bigint,
  minOut: bigint,
): Trade | undefined {
  const full = trade(venue, reserves, side, amountIn)
  return amountIn > 0n && full.out >= minOut ? full : undefined
}
