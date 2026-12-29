const BPS = 10_000n
const MAX_ITERATIONS = 255

const close = (a: bigint, b: bigint): boolean => (a > b ? a - b : b - a) <= 1n

/** StableSwap invariant D by Newton's method; `ann` is the amplification times the token count. */
function invariant(xp: readonly bigint[], ann: bigint): bigint {
  const n = BigInt(xp.length)
  const sum = xp.reduce((a, b) => a + b, 0n)
  let d = sum
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const dp = xp.reduce((acc, x) => (acc * d) / (x * n), d)
    const next = ((ann * sum + dp * n) * d) / ((ann - 1n) * d + (n + 1n) * dp)
    if (close(next, d)) return next
    d = next
  }
  return d
}

/** Balance of token `j` that keeps D when token `i` holds `x`. */
function balanceFor(
  xp: readonly bigint[],
  ann: bigint,
  i: number,
  j: number,
  x: bigint,
  d: bigint,
): bigint {
  const n = BigInt(xp.length)
  const others = xp.map((v, k) => (k === i ? x : v)).filter((_, k) => k !== j)
  const sum = others.reduce((a, b) => a + b, 0n)
  const c = (others.reduce((acc, v) => (acc * d) / (v * n), d) * d) / (ann * n)
  const b = sum + d / ann
  let y = d
  for (let k = 0; k < MAX_ITERATIONS; k++) {
    const next = (y * y + c) / (2n * y + b - d)
    if (close(next, y)) return next
    y = next
  }
  return y
}

/**
 * Output of an Aquarius stable pool swap of `dx` of token `i` for token `j`, with the fee taken
 * from the output. `amp` is get_info's `a`.
 */
export function stableSwapOut(
  reserves: readonly bigint[],
  amp: bigint,
  feeBps: number,
  i: number,
  j: number,
  dx: bigint,
): bigint {
  const ann = amp * BigInt(reserves.length)
  const d = invariant(reserves, ann)
  const dy = reserves[j]! - balanceFor(reserves, ann, i, j, reserves[i]! + dx, d) - 1n
  return dy - (dy * BigInt(feeBps)) / BPS
}

// A ten-thousandth of the pool: large against integer rounding, small against price impact.
const PROBE_DIVISOR = 10_000n

/** Fee-free marginal price of token `i` in units of token `j`: the geometric mean of both sides. */
export function stablePrice(
  reserves: readonly bigint[],
  amp: bigint,
  i: number,
  j: number,
): number {
  const ann = amp * BigInt(reserves.length)
  const d = invariant(reserves, ann)
  const dxi = reserves[i]! / PROBE_DIVISOR + 1n
  const dxj = reserves[j]! / PROBE_DIVISOR + 1n
  const sell = Number(reserves[j]! - balanceFor(reserves, ann, i, j, reserves[i]! + dxi, d))
  const buy = Number(reserves[i]! - balanceFor(reserves, ann, j, i, reserves[j]! + dxj, d))
  return Math.sqrt((sell / Number(dxi)) * (Number(dxj) / buy))
}
