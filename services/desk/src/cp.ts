const BPS = 10_000n

/** An exact constant-product venue as the Aquarius pool and the Soroswap pair compute it. */
export interface CpModel {
  kind: 'aquarius-cp' | 'soroswap'
  feeBps: number
  /** Part of the Aquarius fee that leaves the reserves, in bps of the fee. */
  protocolShareBps: number
}

/** Pool reserves in raw token units. */
export interface CpReserves {
  coin: bigint
  quote: bigint
}

export interface CpSwap {
  amountOut: bigint
  after: CpReserves
}

const ceilDiv = (numerator: bigint, denominator: bigint): bigint =>
  (numerator + denominator - 1n) / denominator

const removedFee = (model: CpModel, amountIn: bigint): bigint =>
  model.kind === 'soroswap'
    ? 0n
    : (ceilDiv(amountIn * BigInt(model.feeBps), BPS) * BigInt(model.protocolShareBps)) / BPS

/**
 * Output of an exact-input swap. Aquarius rounds the fee up and swaps the rest; the Soroswap router
 * quotes floor(in * (1 - fee) * r_out / (r_in + in * (1 - fee))).
 */
export function amountOut(model: CpModel, reserveIn: bigint, reserveOut: bigint, amountIn: bigint) {
  if (model.kind === 'soroswap') {
    const withFee = amountIn * (BPS - BigInt(model.feeBps))
    return (withFee * reserveOut) / (reserveIn * BPS + withFee)
  }
  const swapped = amountIn - ceilDiv(amountIn * BigInt(model.feeBps), BPS)
  return (reserveOut * swapped) / (reserveIn + swapped)
}

/** Reserves after a swap of `amountIn` for `amountOut`; the protocol share of the fee leaves them. */
export function settle(
  model: CpModel,
  reserves: CpReserves,
  coinIn: boolean,
  amountIn: bigint,
  paidOut: bigint,
): CpReserves {
  const kept = amountIn - removedFee(model, amountIn)
  return coinIn
    ? { coin: reserves.coin + kept, quote: reserves.quote - paidOut }
    : { coin: reserves.coin - paidOut, quote: reserves.quote + kept }
}

/** Reserves before a recorded swap, from the reserves it left. */
export function unsettle(
  model: CpModel,
  after: CpReserves,
  coinIn: boolean,
  amountIn: bigint,
  paidOut: bigint,
): CpReserves {
  const kept = amountIn - removedFee(model, amountIn)
  return coinIn
    ? { coin: after.coin - kept, quote: after.quote + paidOut }
    : { coin: after.coin + paidOut, quote: after.quote - kept }
}

export function swapExactIn(
  model: CpModel,
  reserves: CpReserves,
  coinIn: boolean,
  amountIn: bigint,
): CpSwap {
  const [reserveIn, reserveOut] = coinIn
    ? [reserves.coin, reserves.quote]
    : [reserves.quote, reserves.coin]
  const out = amountOut(model, reserveIn, reserveOut, amountIn)
  return { amountOut: out, after: settle(model, reserves, coinIn, amountIn, out) }
}
