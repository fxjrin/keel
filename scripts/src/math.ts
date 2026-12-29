export const TOKEN_DECIMALS = 7
export const PRICE_DECIMALS = 14
export const UNIT = 10n ** BigInt(TOKEN_DECIMALS)
export const PRICE_UNIT = 10n ** BigInt(PRICE_DECIMALS)
export const BPS = 10_000n
export const SOROSWAP_FEE_BPS = 30n

export interface Trade {
  amountIn: bigint
  amountOut: bigint
}

/** Price of the coin in quote units at 14 decimals, from two USD-based oracle prices. */
export function fairPrice(coinUsd: bigint, quoteUsd: bigint): bigint {
  return (coinUsd * PRICE_UNIT) / quoteUsd
}

export function quoteAtFair(coinAmount: bigint, fair: bigint): bigint {
  return (coinAmount * fair) / PRICE_UNIT
}

export function coinAtFair(quoteAmount: bigint, fair: bigint): bigint {
  return (quoteAmount * PRICE_UNIT) / fair
}

/** Price of the base token in quote units at 14 decimals, from pool reserves. */
export function spotPrice(reserveBase: bigint, reserveQuote: bigint): bigint {
  return (reserveQuote * PRICE_UNIT) / reserveBase
}

export function deviationBps(spot: bigint, fair: bigint): number {
  return Number(((spot - fair) * BPS) / fair)
}

/** Soroswap get_amount_out, with the fee rounded up on the input as the pair contract does. */
export function soroswapAmountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) return 0n
  const fee = (amountIn * SOROSWAP_FEE_BPS + BPS - 1n) / BPS
  const inLessFee = amountIn - fee
  return (inLessFee * reserveOut) / (reserveIn + inLessFee)
}

/**
 * Smallest coin input into a Soroswap pair that brings the coin's spot price to `target` or
 * below. The fee stays in the pair, so the post-trade coin reserve grows by the full input.
 */
export function sellToTarget(reserveCoin: bigint, reserveQuote: bigint, target: bigint): Trade {
  const priceAfter = (amountIn: bigint): bigint =>
    spotPrice(
      reserveCoin + amountIn,
      reserveQuote - soroswapAmountOut(amountIn, reserveCoin, reserveQuote),
    )
  if (priceAfter(0n) <= target) return { amountIn: 0n, amountOut: 0n }
  let high = reserveCoin
  while (priceAfter(high) > target) high *= 2n
  let low = 0n
  while (high - low > 1n) {
    const mid = (low + high) / 2n
    if (priceAfter(mid) <= target) high = mid
    else low = mid
  }
  return { amountIn: high, amountOut: soroswapAmountOut(high, reserveCoin, reserveQuote) }
}

export function formatUnits(value: bigint, decimals: number): string {
  const sign = value < 0n ? '-' : ''
  const digits = (value < 0n ? -value : value).toString().padStart(decimals + 1, '0')
  return `${sign}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`
}

/** Parses a plain decimal string such as "12.5" into fixed point; rejects anything else. */
export function parseUnits(text: string, decimals: number): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text)
  const whole = match?.[1]
  const fraction = match?.[2] ?? ''
  if (whole === undefined || fraction.length > decimals) {
    throw new Error(`"${text}" is not a decimal amount with at most ${decimals} decimals`)
  }
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0'))
}
