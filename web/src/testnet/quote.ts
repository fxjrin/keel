import {
  type Reserves,
  type Side,
  type VenueModel,
  deviationBps,
  mulDivFloor,
  sizeToPrice,
  trade,
} from '@keel/core'

const BPS = 10_000n

export interface PoolQuote {
  side: Side
  amountIn: bigint
  amountOut: bigint
  /** Distance from the real rate once this trade is done. */
  afterBps: number
}

export interface Priced {
  reserves: Reserves
  fair: bigint
}

/** What an ordinary trade of `amountIn` would pay out and where it would leave the price. */
export function quoteTrade(
  model: VenueModel,
  { reserves, fair }: Priced,
  side: Side,
  amountIn: bigint,
): PoolQuote {
  const { out, after } = trade(model, reserves, side, amountIn)
  return { side, amountIn, amountOut: out, afterBps: Number(deviationBps(after, fair)) }
}

/** The input that moves the pool `offBps` past the real rate, or zero when it is there already. */
export function sizeToMove(
  model: VenueModel,
  { reserves, fair }: Priced,
  side: Side,
  offBps: number,
): bigint {
  const factor = side === 'buy' ? BPS + BigInt(offBps) : BPS - BigInt(offBps)
  const size = sizeToPrice(model, reserves, side, mulDivFloor(fair, factor, BPS))
  return size > 0n ? size : 0n
}
