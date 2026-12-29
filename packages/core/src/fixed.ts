/** Reflector prices carry 14 decimals; every price in this package uses the same scale. */
export const PRICE_DECIMALS = 14
export const PRICE_SCALE = 10n ** BigInt(PRICE_DECIMALS)
/** Keel accepts only 7-decimal tokens, so raw amounts of coin and quote share one scale. */
export const TOKEN_DECIMALS = 7
export const BPS = 10_000n

/** `floor(a * b / divisor)` for a positive divisor, like the contract's `mul_div_floor`. */
export function mulDivFloor(a: bigint, b: bigint, divisor: bigint): bigint {
  if (divisor <= 0n) throw new RangeError('divisor must be positive')
  const product = a * b
  const quotient = product / divisor
  return product % divisor !== 0n && product < 0n ? quotient - 1n : quotient
}

/** `ceil(a * b / divisor)` for a positive divisor, like the contract's `mul_div_ceil`. */
export function mulDivCeil(a: bigint, b: bigint, divisor: bigint): bigint {
  return -mulDivFloor(-a, b, divisor)
}

/** Largest integer whose square is at most `value`. */
export function isqrt(value: bigint): bigint {
  if (value < 0n) throw new RangeError('square root of a negative number')
  if (value < 2n) return value
  // Newton's method falls monotonically to the floor root from any start at or above it
  let x = 1n << BigInt(Math.ceil(value.toString(2).length / 2))
  for (;;) {
    const next = (x + value / x) >> 1n
    if (next >= x) return x
    x = next
  }
}

/** Exact decimal text of a fixed-point amount, for example 12.3456789 for 123456789n at 7. */
export function formatUnits(value: bigint, decimals: number): string {
  const sign = value < 0n ? '-' : ''
  const digits = (value < 0n ? -value : value).toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  return decimals === 0 ? `${sign}${whole}` : `${sign}${whole}.${digits.slice(-decimals)}`
}
