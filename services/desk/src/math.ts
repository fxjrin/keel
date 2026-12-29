/** Reflector prices and every price this module returns carry 14 decimals. */
export const PRICE_DECIMALS = 14
export const PRICE_SCALE = 10n ** BigInt(PRICE_DECIMALS)
// Deviation is computed in hundredths of a basis point, then rounded once.
const CENTI_BPS = 1_000_000n

/** Fair price of the coin in quote units: USD per coin over USD per quote, 14 decimals. */
export function fairPrice(coinUsd: bigint, quoteUsd: bigint): bigint {
  if (coinUsd <= 0n || quoteUsd <= 0n) throw new RangeError('oracle prices must be positive')
  return (coinUsd * PRICE_SCALE) / quoteUsd
}

/** Reserve-ratio spot price of the coin in quote units, 14 decimals. */
export function spotPrice(
  reserveCoin: bigint,
  reserveQuote: bigint,
  coinDecimals: number,
  quoteDecimals: number,
): bigint {
  if (reserveCoin <= 0n) throw new RangeError('coin reserve must be positive')
  const shift = PRICE_DECIMALS + coinDecimals - quoteDecimals
  return shift >= 0
    ? (reserveQuote * 10n ** BigInt(shift)) / reserveCoin
    : reserveQuote / (reserveCoin * 10n ** BigInt(-shift))
}

const roundHalfAway = (numerator: bigint, denominator: bigint): bigint => {
  const half = denominator / 2n
  return numerator >= 0n ? (numerator + half) / denominator : -((-numerator + half) / denominator)
}

/** Signed deviation of `price` from `fair` in basis points, rounded to 0.01 bps. */
export function deviationBps(price: bigint, fair: bigint): number {
  if (fair <= 0n) throw new RangeError('fair price must be positive')
  return Number(roundHalfAway((price - fair) * CENTI_BPS, fair)) / 100
}

/** Decimal string of a fixed-point value, for JSON that must stay exact. */
export function formatFixed(value: bigint, decimals: number): string {
  const negative = value < 0n
  const digits = (negative ? -value : value).toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, '')
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`
}

export const toNumber = (value: bigint, decimals: number): number =>
  Number(formatFixed(value, decimals))

/** A constant-product pool in whole token units. */
export interface CpPool {
  reserveCoin: number
  reserveQuote: number
  /** Total swap fee, taken from the input. */
  feeBps: number
  /** Part of the fee that leaves the reserves (the Aquarius protocol share); the rest stays. */
  protocolShareBps: number
}

export type FairSide = 'buy' | 'sell' | 'none'

export interface ToFair {
  /** `buy` means buy the coin with quote, `sell` means sell the coin for quote. */
  side: FairSide
  /** Input amount in whole units of the token paid in (quote for buy, coin for sell). */
  amountIn: number
}

/** Positive root of a*d^2 + b*d + c = 0, in the cancellation-free form for c < 0. */
const positiveRoot = (a: number, b: number, c: number): number =>
  (-2 * c) / (b + Math.sqrt(b * b - 4 * a * c))

/**
 * The single trade that moves the pool's reserve-ratio spot onto `fair`. Only the fee-free part of
 * the input is swapped, while the input minus the protocol share is added to the reserves, so the
 * fee raises the size needed.
 */
export function amountToFair(pool: CpPool, fair: number): ToFair {
  const { reserveCoin: x, reserveQuote: y } = pool
  const spot = y / x
  if (spot === fair || !(fair > 0)) return { side: 'none', amountIn: 0 }
  const kept = 1 - (pool.feeBps * pool.protocolShareBps) / 1e8
  const swapped = 1 - pool.feeBps / 1e4
  const a = kept * swapped
  if (spot < fair) {
    // (y + kept*d) * (y + swapped*d) = fair * x * y
    return { side: 'buy', amountIn: positiveRoot(a, y * (kept + swapped), y * y - fair * x * y) }
  }
  // (x + kept*d) * (x + swapped*d) = x * y / fair
  return { side: 'sell', amountIn: positiveRoot(a, x * (kept + swapped), x * x - (x * y) / fair) }
}

/** FX markets close from Friday 21:00 to Sunday 21:00 UTC, so FX feeds stand still then. */
export function isFxWeekend(at: Date): boolean {
  const day = at.getUTCDay()
  const hour = at.getUTCHours()
  return (day === 5 && hour >= 21) || day === 6 || (day === 0 && hour < 21)
}

function sqrtBigint(value: bigint): bigint {
  if (value < 2n) return value
  const estimate = BigInt(Math.ceil(Math.sqrt(Number(value))))
  // Newton's method falls monotonically to floor(sqrt) from any start at or above the root.
  let x = estimate + estimate / 1_000n + 2n
  for (;;) {
    const next = (x + value / x) >> 1n
    if (next >= x) return x
    x = next
  }
}

/**
 * Mid price from a two-sided quote. Both sides pay the pool fee, so the geometric mean of the
 * sell price and the buy price cancels it to first order.
 */
export function geometricMid(bid: bigint, ask: bigint): bigint {
  if (bid <= 0n || ask <= 0n) throw new RangeError('quotes must be positive')
  return sqrtBigint(bid * ask)
}
