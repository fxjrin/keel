import { describe, expect, it } from 'vitest'
import { BPS, PRICE_SCALE as P } from '../src/fixed.js'
import {
  type Fair,
  type Reserves,
  type Side,
  bandPrices,
  deviationBps,
  sideOf,
} from '../src/price.js'
import { type MandateTerms, simulateRebalance } from '../src/rules.js'
import { type PlanInput, type TradePlan, planRebalance, sizeToPrice } from '../src/sizing.js'
import { type VenueModel, trade, venueFeeBps } from '../src/venue.js'
import { EUR, FAIR, LOOSE, TERMS, UNIT, pool } from './fixture.js'

const AQUA10: VenueModel = { kind: 'aquarius', feeBps: 10n }
const AQUA30: VenueModel = { kind: 'aquarius', feeBps: 30n }
const PAIR: VenueModel = { kind: 'soroswap' }

const input = (overrides: Partial<PlanInput>): PlanInput => ({
  venue: AQUA10,
  reserves: pool(-180n),
  fair: FAIR,
  bandBps: 50n,
  terms: LOOSE,
  spentToday: 0n,
  ...overrides,
})

const expectTrade = (plan: ReturnType<typeof planRebalance>): TradePlan => {
  if (plan.kind !== 'trade') throw new Error(`expected a trade, got skip ${plan.reason}`)
  return plan
}

/** Replays a plan through the contract rules and returns the receipt. */
const replay = (plan: TradePlan, at: PlanInput) => {
  const result = simulateRebalance({
    ...at,
    side: plan.side,
    amountIn: plan.amountIn,
    minOut: plan.minOut,
  })
  if (!result.ok) throw new Error(`contract rules refuse the plan: ${result.error}`)
  return result.receipt
}

// the spot after one more unit than the plan, for maximality checks
const nextSpot = (plan: TradePlan, at: PlanInput): Reserves =>
  trade(at.venue, at.reserves, plan.side, plan.amountIn + 1n).after

describe('planRebalance targets the point where the next unit earns nothing', () => {
  const cases: [string, VenueModel, bigint, bigint][] = [
    ['Aquarius 0.10% buy', AQUA10, -180n, -10n],
    ['Aquarius 0.30% buy', AQUA30, -180n, -30n],
    ['Soroswap buy', PAIR, -180n, -30n],
    ['Aquarius 0.10% sell', AQUA10, 250n, 10n],
    ['Soroswap sell', PAIR, 250n, 30n],
  ]
  it.each(cases)('%s', (_name, venue, dev, expectedS1) => {
    const at = input({ venue, reserves: pool(dev) })
    const plan = expectTrade(planRebalance(at))
    const receipt = replay(plan, at)

    expect(plan.limit).toBe('fair')
    expect(plan.side).toBe(dev < 0n ? 'buy' : 'sell')
    // marginal price with the fee lands on fair: spot = fair * (1 -/+ fee)
    expect(plan.s1Bps).toBe(expectedS1)
    expect(receipt.s1Bps).toBe(plan.s1Bps)
    expect(receipt.amountOut).toBe(plan.minOut)
    expect(receipt.edge).toBe(plan.edge)
    expect(receipt.bounty).toBe(plan.bounty)
    expect(plan.edge).toBeGreaterThan(0n)
    const beyond = deviationBps(nextSpot(plan, at), EUR)
    expect(dev < 0n ? beyond >= expectedS1 : beyond <= expectedS1).toBe(true)
  })
})

describe('planRebalance clips the size', () => {
  it('to the per-trade cap', () => {
    const terms = { ...LOOSE, maxTradeQuote: 50n * UNIT }
    const buy = expectTrade(planRebalance(input({ terms })))
    expect([buy.limit, buy.amountIn, buy.notional]).toEqual(['trade-cap', 50n * UNIT, 50n * UNIT])

    const fair = { lo: EUR, hi: EUR + 1n }
    const sell = expectTrade(planRebalance(input({ terms, fair, reserves: pool(180n) })))
    expect([sell.limit, sell.amountIn]).toEqual(['trade-cap', (50n * UNIT * P) / (EUR + 1n)])
    expect(sell.notional).toBeLessThanOrEqual(50n * UNIT)
  })

  it('to what is left of the daily cap', () => {
    const plan = expectTrade(planRebalance(input({ terms: TERMS, spentToday: 4_990n * UNIT })))
    expect([plan.limit, plan.amountIn]).toEqual(['daily-cap', 10n * UNIT])
  })

  it('to the inventory the treasury holds and allows', () => {
    const plan = expectTrade(planRebalance(input({ available: 7n * UNIT })))
    expect([plan.limit, plan.amountIn]).toEqual(['inventory', 7n * UNIT])
  })

  it('to the execution rule when the pool sits just past the band edge', () => {
    const at = input({ reserves: pool(-65n) })
    const plan = expectTrade(planRebalance(at))
    expect(plan.limit).toBe('execution')
    replay(plan, at)
    const more = trade(at.venue, at.reserves, 'buy', plan.amountIn + 1n)
    expect(
      simulateRebalance({ ...at, side: 'buy', amountIn: plan.amountIn + 1n, minOut: more.out }),
    ).toEqual({ ok: false, error: 'ExecutionOutsideBand' })
  })
})

describe('planRebalance skips', () => {
  it('inside the band', () => {
    expect(planRebalance(input({ reserves: pool(-50n) }))).toEqual({
      kind: 'skip',
      reason: 'inside-band',
    })
  })

  it('when the daily cap is spent', () => {
    expect(planRebalance(input({ terms: TERMS, spentToday: TERMS.dailyCapQuote }))).toEqual({
      kind: 'skip',
      reason: 'daily-cap',
      side: 'buy',
    })
  })

  it('when no size passes the execution rule', () => {
    // the first unit already costs more than the band edge once the fee is paid
    expect(planRebalance(input({ reserves: pool(-52n) }))).toEqual({
      kind: 'skip',
      reason: 'execution',
      side: 'buy',
    })
  })

  it('when the treasury has nothing to trade', () => {
    expect(planRebalance(input({ available: 0n }))).toEqual({
      kind: 'skip',
      reason: 'inventory',
      side: 'buy',
    })
  })
})

describe('sizeToPrice', () => {
  // the contract tests' bisection: largest input whose post-trade spot stays on the near side
  const bisect = (venue: VenueModel, r: Reserves, side: Side, target: bigint): bigint => {
    const ok = (d: bigint): boolean => {
      const after = trade(venue, r, side, d).after
      return side === 'buy'
        ? after.quote * P <= target * after.coin
        : after.quote * P >= target * after.coin
    }
    let [lo, hi] = [0n, side === 'buy' ? r.quote * 10n : r.coin * 10n]
    while (hi - lo > 1n) {
      const mid = (lo + hi) / 2n
      if (ok(mid)) lo = mid
      else hi = mid
    }
    return lo
  }

  it.each([
    ['buy', AQUA10, -900n],
    ['buy', PAIR, -180n],
    ['sell', AQUA30, 400n],
    ['sell', PAIR, 75n],
  ] as const)('matches a bisection to the unit (%s on %o)', (side, venue, dev) => {
    const r = pool(dev)
    expect(sizeToPrice(venue, r, side, EUR)).toBe(bisect(venue, r, side, EUR))
  })

  it('is zero when the spot is already at or past the target', () => {
    expect(sizeToPrice(PAIR, pool(-10n), 'buy', (EUR * 9_000n) / BPS)).toBe(0n)
    expect(sizeToPrice(PAIR, pool(10n), 'sell', (EUR * 11_000n) / BPS)).toBe(0n)
  })
})

// xorshift64: deterministic, so a failing case reproduces
const rng = (seed: bigint) => {
  let state = seed
  return (below: bigint): bigint => {
    state ^= (state << 13n) & 0xffff_ffff_ffff_ffffn
    state ^= state >> 7n
    state ^= (state << 17n) & 0xffff_ffff_ffff_ffffn
    return state % below
  }
}

describe('planRebalance against the contract rules on random pools', () => {
  const next = rng(0x9e37_79b9_7f4a_7c15n)
  const venues: VenueModel[] = [PAIR, AQUA10, AQUA30, { kind: 'aquarius', feeBps: 100n }]

  it('never buys above fair * (1 - band), never sells below fair * (1 + band), never crosses fair', () => {
    let trades = 0
    for (let i = 0; i < 400; i++) {
      const venue = venues[Number(next(4n))] ?? PAIR
      const lo = 10n ** (10n + next(6n)) + next(10n ** 14n)
      const fair: Fair = { lo, hi: lo + next(2n) }
      const bandBps = 1n + next(300n)
      const dev = next(3_000n) - 1_500n
      const coin = 10n ** (6n + next(8n)) + next(10n ** 9n)
      const reserves = { coin, quote: (coin * lo * (BPS + dev)) / BPS / P + 1n }
      const terms: MandateTerms = {
        maxTradeQuote: 1n + next(10n ** 12n),
        dailyCapQuote: 1n + next(10n ** 13n),
        keeperShareBps: next(10_000n),
        keeperCapQuote: next(10n ** 10n),
      }
      const at: PlanInput = { venue, reserves, fair, bandBps, terms, spentToday: next(10n ** 11n) }
      const plan = planRebalance(at)
      if (plan.kind === 'skip') continue
      trades++
      const receipt = replay(plan, at)
      const band = bandPrices(fair, bandBps)
      const { after } = receipt
      if (plan.side === 'buy') {
        expect(plan.amountIn * P).toBeLessThanOrEqual(band.buyLimit * plan.minOut)
        expect(after.quote * P).toBeLessThanOrEqual(fair.lo * after.coin)
      } else {
        expect(plan.minOut * P).toBeGreaterThanOrEqual(band.sellLimit * plan.amountIn)
        expect(after.quote * P).toBeGreaterThanOrEqual(fair.hi * after.coin)
      }
      expect(receipt.edge).toBeGreaterThanOrEqual(0n)
      expect(receipt.bountyQuote * BPS).toBeLessThanOrEqual(receipt.edge * terms.keeperShareBps)
      if (plan.limit === 'fair' && venueFeeBps(venue) < bandBps) {
        expect(sideOf(after, bandPrices(fair, bandBps))).toBeUndefined()
      }
    }
    expect(trades).toBeGreaterThan(100)
  })
})
