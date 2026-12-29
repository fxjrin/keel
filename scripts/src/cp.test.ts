import { describe, expect, it } from 'vitest'
import {
  type CpVenue,
  type Fair,
  type Reserves,
  type Swap,
  amountOut,
  band,
  compareSpot,
  crossesFair,
  deviationBps,
  estimateInput,
  executesInsideBand,
  isqrt,
  keeperTrade,
  notional,
  offFair,
  payout,
  sideAllowed,
  swap,
  swapFee,
  tradeToSpot,
} from './cp.js'
import { soroswapAmountOut } from './math.js'

const AQUARIUS_30: CpVenue = { kind: 'aquarius', feeBps: 30n }
const AQUARIUS_10: CpVenue = { kind: 'aquarius', feeBps: 10n }
const SOROSWAP: CpVenue = { kind: 'soroswap', feeBps: 30n }
const VENUES = [AQUARIUS_30, AQUARIUS_10, SOROSWAP] as const

// Lane B as seeded on testnet: 2,000 USDC against tBRL at Reflector BRL / USDC
const LANE_B: Reserves = { coin: 113_409_703_575n, quote: 20_000_000_000n }
const FAIR_BRL: Fair = { lo: 17_635_175_271_188n, hi: 17_635_175_271_189n }
const NO_LIMITS = { maxQuote: 10n ** 15n, quoteAvailable: 10n ** 15n, coinAvailable: 10n ** 15n }

const pushed = (venue: CpVenue, reserves: Reserves, bps: bigint, dir: 'below' | 'above') => {
  const trade = tradeToSpot(venue, reserves, offFair(FAIR_BRL.lo, bps, dir))
  if (!trade) throw new Error('expected a trade')
  return trade.after
}

describe('swap fee and output', () => {
  it('rounds the fee up on the input', () => {
    expect(swapFee(AQUARIUS_10, 1n)).toBe(1n)
    expect(swapFee(AQUARIUS_10, 1_000n)).toBe(1n)
    expect(swapFee(AQUARIUS_10, 1_001n)).toBe(2n)
    expect(swapFee(SOROSWAP, 333n)).toBe(1n)
    expect(swapFee(SOROSWAP, 334n)).toBe(2n)
  })

  it('charges Soroswap exactly ceil(in * 3 / 1000)', () => {
    for (let amountIn = 1n; amountIn < 5_000n; amountIn += 7n) {
      expect(swapFee(SOROSWAP, amountIn)).toBe((amountIn * 3n + 999n) / 1000n)
    }
  })

  it('reproduces the testnet Aquarius swap and reserve update to the unit', () => {
    // XLM in, USDC out on CAYBMZYJ... (fee 30): out 6_455_531, half the fee leaves the reserves
    const pool: Reserves = { coin: 27_216_841_011_900n, quote: 17_622_791_887_791n }
    const trade = swap(AQUARIUS_30, pool, 'sell', 10_000_000n)
    expect(trade.amountOut).toBe(6_455_531n)
    expect(trade.after).toEqual({ coin: 27_216_850_996_900n, quote: 17_622_785_432_260n })
  })

  it('reproduces the testnet Soroswap quote and keeps the whole input in the pair', () => {
    const pair: Reserves = { coin: 83_796_998n, quote: 25_977_769_337n }
    const trade = swap(SOROSWAP, pair, 'sell', 1_000_000_001n)
    expect(trade.amountOut).toBe(23_963_645_418n)
    expect(trade.after).toEqual({ coin: 1_083_796_999n, quote: 25_977_769_337n - 23_963_645_418n })
    expect(amountOut(SOROSWAP, 333n, pair.coin, pair.quote)).toBe(
      soroswapAmountOut(333n, pair.coin, pair.quote),
    )
  })

  it('keeps the floor of half an odd Aquarius fee outside the reserves', () => {
    const trade = swap(AQUARIUS_30, LANE_B, 'buy', 1_001n)
    expect(swapFee(AQUARIUS_30, 1_001n)).toBe(4n)
    expect(trade.after.quote).toBe(LANE_B.quote + 1_001n - 2n)
    const odd = swap(AQUARIUS_10, LANE_B, 'buy', 2_001n)
    expect(swapFee(AQUARIUS_10, 2_001n)).toBe(3n)
    expect(odd.after.quote).toBe(LANE_B.quote + 2_001n - 1n)
  })
})

describe('isqrt', () => {
  it('returns the floor of the square root', () => {
    expect(isqrt(0n)).toBe(0n)
    expect(isqrt(15n)).toBe(3n)
    expect(isqrt(16n)).toBe(4n)
    const big = 10n ** 40n + 12_345n
    const root = isqrt(big)
    expect(root * root <= big && (root + 1n) * (root + 1n) > big).toBe(true)
  })
})

describe('tradeToSpot', () => {
  for (const venue of VENUES) {
    for (const dir of ['below', 'above'] as const) {
      it(`${venue.kind} ${venue.feeBps} bps: the smallest input that reaches 150 bps ${dir} fair`, () => {
        const target = offFair(FAIR_BRL.lo, 150n, dir)
        const trade = tradeToSpot(venue, LANE_B, target)
        if (!trade) throw new Error('expected a trade')
        const reached = (t: Swap): boolean =>
          dir === 'below' ? compareSpot(t.after, target) <= 0 : compareSpot(t.after, target) >= 0
        expect(trade.side).toBe(dir === 'below' ? 'sell' : 'buy')
        expect(reached(trade)).toBe(true)
        expect(reached(swap(venue, LANE_B, trade.side, trade.amountIn - 1n))).toBe(false)
        expect(deviationBps(trade.after, FAIR_BRL.lo)).toBe(dir === 'below' ? -150n : 150n)
      })
    }
  }

  it('lands the closed-form estimate a few units under the exact input', () => {
    for (const venue of VENUES) {
      for (const bps of [10n, 150n, 400n]) {
        const target = offFair(FAIR_BRL.lo, bps, 'below')
        const exact = tradeToSpot(venue, LANE_B, target)?.amountIn ?? 0n
        const gap = exact - estimateInput(venue, LANE_B, target)
        expect(gap).toBeGreaterThanOrEqual(0n)
        expect(gap).toBeLessThanOrEqual(8n)
      }
    }
  })

  it('needs no trade at the target', () => {
    const at = { coin: 100n * 10n ** 7n, quote: 100n * 10n ** 7n }
    expect(tradeToSpot(SOROSWAP, at, 10n ** 14n)).toBeUndefined()
  })
})

describe('keeperTrade', () => {
  const accepted = (venue: CpVenue, reserves: Reserves, trade: Swap, bandBps: bigint): void => {
    const edges = band(FAIR_BRL, bandBps)
    expect(sideAllowed(reserves, edges, trade.side)).toBe(true)
    expect(crossesFair(trade.after, FAIR_BRL, trade.side)).toBe(false)
    expect(executesInsideBand(trade, edges)).toBe(true)
    expect(trade).toEqual(swap(venue, reserves, trade.side, trade.amountIn))
  }

  it('buys below the band up to where the marginal price, fee included, reaches fair', () => {
    for (const venue of VENUES) {
      const below = pushed(venue, LANE_B, 250n, 'below')
      const trade = keeperTrade(venue, below, FAIR_BRL, 50n, NO_LIMITS)
      if (!trade) throw new Error('expected a trade')
      accepted(venue, below, trade, 50n)
      const edge = (t: Swap): bigint => payout(t, FAIR_BRL, 0n, 0n).edge
      const step = trade.amountIn / 1_000n
      expect(edge(trade)).toBeGreaterThan(0n)
      expect(edge(trade)).toBeGreaterThanOrEqual(
        edge(swap(venue, below, 'buy', trade.amountIn - step)),
      )
      expect(edge(trade)).toBeGreaterThanOrEqual(
        edge(swap(venue, below, 'buy', trade.amountIn + step)),
      )
      // spot lands one fee under fair, where the next unit would cost fair; truncation reads -fee + 1
      const landed = deviationBps(trade.after, FAIR_BRL.lo)
      expect(landed >= -venue.feeBps && landed <= 1n - venue.feeBps).toBe(true)
    }
  })

  it('sells above the band and stops short of fair', () => {
    for (const venue of VENUES) {
      const above = pushed(venue, LANE_B, 250n, 'above')
      const trade = keeperTrade(venue, above, FAIR_BRL, 50n, NO_LIMITS)
      if (!trade) throw new Error('expected a trade')
      expect(trade.side).toBe('sell')
      accepted(venue, above, trade, 50n)
      expect(payout(trade, FAIR_BRL, 0n, 0n).edge).toBeGreaterThan(0n)
    }
  })

  it('stops at the execution bound when the band is wide', () => {
    const below = pushed(AQUARIUS_30, LANE_B, 150n, 'below')
    const trade = keeperTrade(AQUARIUS_30, below, FAIR_BRL, 100n, NO_LIMITS)
    if (!trade) throw new Error('expected a trade')
    accepted(AQUARIUS_30, below, trade, 100n)
    const bigger = swap(AQUARIUS_30, below, 'buy', trade.amountIn + 1n)
    expect(executesInsideBand(bigger, band(FAIR_BRL, 100n))).toBe(false)
  })

  it('clips the trade to the quote cap and to the coin it may sell', () => {
    const below = pushed(SOROSWAP, LANE_B, 250n, 'below')
    const capped = keeperTrade(SOROSWAP, below, FAIR_BRL, 50n, {
      ...NO_LIMITS,
      maxQuote: 5_0000000n,
    })
    expect(capped?.amountIn).toBe(5_0000000n)

    const above = pushed(SOROSWAP, LANE_B, 250n, 'above')
    const short = keeperTrade(SOROSWAP, above, FAIR_BRL, 50n, {
      ...NO_LIMITS,
      coinAvailable: 9_0000000n,
    })
    expect(short?.amountIn).toBe(9_0000000n)
    const sellCap = keeperTrade(SOROSWAP, above, FAIR_BRL, 50n, {
      ...NO_LIMITS,
      maxQuote: 1_0000000n,
    })
    if (!sellCap) throw new Error('expected a trade')
    expect(notional('sell', sellCap.amountIn, FAIR_BRL)).toBeLessThanOrEqual(1_0000000n)
    expect(notional('sell', sellCap.amountIn + 1n, FAIR_BRL)).toBeGreaterThan(1_0000000n)
  })

  it('does nothing inside the band or where no trade can beat the band edge', () => {
    expect(keeperTrade(SOROSWAP, LANE_B, FAIR_BRL, 50n, NO_LIMITS)).toBeUndefined()
    // 55 bps below a 50 bps band: one unit already costs more than the band edge after the fee
    const barelyOut = pushed(SOROSWAP, LANE_B, 55n, 'below')
    expect(sideAllowed(barelyOut, band(FAIR_BRL, 50n), 'buy')).toBe(true)
    expect(keeperTrade(SOROSWAP, barelyOut, FAIR_BRL, 50n, NO_LIMITS)).toBeUndefined()
  })

  it('always returns a trade the contract accepts, across random pools', () => {
    let seed = 20_261_220n
    const next = (range: bigint): bigint => {
      seed = (seed * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) % 2n ** 64n
      return (seed >> 16n) % range
    }
    for (let i = 0; i < 200; i++) {
      const venue = VENUES[Number(next(3n))] ?? SOROSWAP
      const pool = { coin: 10n ** 9n + next(10n ** 12n), quote: 10n ** 9n + next(10n ** 12n) }
      const fairLo = (pool.quote * 10n ** 14n) / pool.coin
      const fair = { lo: fairLo, hi: fairLo + 1n }
      const bandBps = 20n + next(150n)
      const bps = next(600n) + 1n
      const dir = next(2n) === 0n ? 'below' : 'above'
      const start = tradeToSpot(venue, pool, offFair(fairLo, bps, dir))?.after ?? pool
      const limits = {
        maxQuote: 1n + next(10n ** 11n),
        quoteAvailable: 10n ** 15n,
        coinAvailable: 10n ** 15n,
      }
      const trade = keeperTrade(venue, start, fair, bandBps, limits)
      if (!trade) continue
      const edges = band(fair, bandBps)
      expect(sideAllowed(start, edges, trade.side)).toBe(true)
      expect(crossesFair(trade.after, fair, trade.side)).toBe(false)
      expect(executesInsideBand(trade, edges)).toBe(true)
      expect(notional(trade.side, trade.amountIn, fair)).toBeLessThanOrEqual(limits.maxQuote)
      expect(payout(trade, fair, 0n, 0n).edge).toBeGreaterThanOrEqual(0n)
    }
  })
})

describe('payout', () => {
  it('pays the keeper its share of the edge in the asset received, capped', () => {
    const fair: Fair = { lo: 2n * 10n ** 14n, hi: 2n * 10n ** 14n }
    const buy: Swap = { side: 'buy', amountIn: 1_000n, amountOut: 600n, after: LANE_B }
    expect(payout(buy, fair, 2_000n, 1_000n)).toEqual({ edge: 200n, bounty: 20n })
    expect(payout(buy, fair, 2_000n, 10n)).toEqual({ edge: 200n, bounty: 5n })
    const sell: Swap = { side: 'sell', amountIn: 500n, amountOut: 1_100n, after: LANE_B }
    expect(payout(sell, fair, 1_000n, 1_000n)).toEqual({ edge: 100n, bounty: 10n })
  })
})
