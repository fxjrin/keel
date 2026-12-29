import { describe, expect, it } from 'vitest'
import { BPS, PRICE_SCALE as P } from '../src/fixed.js'
import { deviationBps } from '../src/price.js'
import {
  notionalQuote,
  payout,
  simulateRebalance,
  spentToday,
  type RebalanceRequest,
} from '../src/rules.js'
import { trade, type VenueModel } from '../src/venue.js'
import { EUR, FAIR, POOL_COIN, TERMS, UNIT, pool } from './fixture.js'

const AQUA: VenueModel = { kind: 'aquarius', feeBps: 10n }
const PAIR: VenueModel = { kind: 'soroswap' }

const request = (overrides: Partial<RebalanceRequest>): RebalanceRequest => ({
  venue: AQUA,
  reserves: pool(-180n),
  fair: FAIR,
  bandBps: 50n,
  terms: TERMS,
  spentToday: 0n,
  side: 'buy',
  amountIn: 100n * UNIT,
  minOut: 1n,
  ...overrides,
})

const withFullOutput = (overrides: Partial<RebalanceRequest>): RebalanceRequest => {
  const base = request(overrides)
  return { ...base, minOut: trade(base.venue, base.reserves, base.side, base.amountIn).out }
}

describe('notionalQuote', () => {
  it('counts a buy at its input and a sell at fair hi, rounded up', () => {
    expect(notionalQuote('buy', 123n, { lo: 1n, hi: 2n })).toBe(123n)
    expect(notionalQuote('sell', 3n, { lo: P / 2n - 1n, hi: P / 2n })).toBe(2n)
    expect(notionalQuote('sell', 100n * UNIT, FAIR)).toBe(1_070_400_000n)
  })
})

describe('spentToday', () => {
  it('carries the spend within one UTC day and resets on the next', () => {
    const day = 20_805n
    const noon = Number(day) * 86_400 + 43_200
    expect(spentToday({ day, spentQuote: 7n }, noon)).toBe(7n)
    expect(spentToday({ day, spentQuote: 7n }, noon + 43_200)).toBe(0n)
  })
})

describe('payout', () => {
  it('pays a buy bounty in coin, converted at fair hi and rounded down', () => {
    const fair = { lo: EUR, hi: EUR + 1n }
    const out = 1_000n * UNIT
    const amountIn = 1_050n * UNIT
    const edge = (out * EUR) / P - amountIn
    const bountyQuote = (edge * 2_000n) / BPS
    expect(payout('buy', amountIn, out, fair, TERMS)).toEqual({
      edge,
      bountyQuote,
      bounty: (bountyQuote * P) / (EUR + 1n),
    })
  })

  it('pays a sell bounty in quote after valuing the input at fair hi, rounded up', () => {
    const fair = { lo: EUR, hi: EUR + 1n }
    const amountIn = 1_000n * UNIT
    const out = 1_080n * UNIT
    const edge = out - (amountIn * (EUR + 1n) + P - 1n) / P
    expect(payout('sell', amountIn, out, fair, TERMS)).toEqual({
      edge,
      bountyQuote: (edge * 2_000n) / BPS,
      bounty: (edge * 2_000n) / BPS,
    })
  })

  it('caps the bounty and pays nothing at zero share', () => {
    const big = payout('sell', 1_000n * UNIT, 2_000n * UNIT, FAIR, TERMS)
    expect(big.bountyQuote).toBe(TERMS.keeperCapQuote)
    const none = payout('sell', 1_000n * UNIT, 2_000n * UNIT, FAIR, {
      ...TERMS,
      keeperShareBps: 0n,
    })
    expect(none.bounty).toBe(0n)
    expect(none.edge).toBeGreaterThan(0n)
  })
})

describe('simulateRebalance', () => {
  it('accepts a buy toward fair and reports the receipt the contract would return', () => {
    const req = withFullOutput({})
    const result = simulateRebalance(req)
    const expected = trade(AQUA, req.reserves, 'buy', req.amountIn)
    expect(result).toEqual({
      ok: true,
      receipt: {
        amountIn: req.amountIn,
        amountOut: expected.out,
        fair: EUR,
        s0Bps: -180n,
        s1Bps: deviationBps(expected.after, EUR),
        notional: req.amountIn,
        after: expected.after,
        ...payout('buy', req.amountIn, expected.out, FAIR, TERMS),
      },
    })
  })

  it('rejects non-positive amounts first', () => {
    expect(simulateRebalance(request({ amountIn: 0n }))).toEqual({
      ok: false,
      error: 'InvalidAmount',
    })
    expect(simulateRebalance(request({ minOut: 0n }))).toEqual({
      ok: false,
      error: 'InvalidAmount',
    })
  })

  it('rejects an empty venue', () => {
    expect(simulateRebalance(request({ reserves: { coin: 0n, quote: UNIT } }))).toEqual({
      ok: false,
      error: 'EmptyVenue',
    })
  })

  it('treats a spot on the band edge as inside and checks the side', () => {
    expect(simulateRebalance(request({ reserves: pool(-50n) }))).toEqual({
      ok: false,
      error: 'InsideBand',
    })
    expect(simulateRebalance(request({ reserves: pool(-50n), side: 'sell' }))).toEqual({
      ok: false,
      error: 'InsideBand',
    })
    expect(simulateRebalance(request({ side: 'sell' }))).toEqual({
      ok: false,
      error: 'WrongSide',
    })
    expect(simulateRebalance(request({ reserves: pool(180n) }))).toEqual({
      ok: false,
      error: 'WrongSide',
    })
  })

  it('counts a sell against the trade cap at fair', () => {
    const terms = { ...TERMS, maxTradeQuote: 100n * UNIT }
    const atCap = (100n * UNIT * P) / EUR
    const sell = { reserves: pool(180n), side: 'sell' as const, terms }
    expect(simulateRebalance(withFullOutput({ ...sell, amountIn: atCap })).ok).toBe(true)
    expect(simulateRebalance(withFullOutput({ ...sell, amountIn: atCap + 1n }))).toEqual({
      ok: false,
      error: 'TradeCapExceeded',
    })
  })

  it('adds the day spend before the daily cap', () => {
    const spent = TERMS.dailyCapQuote - 50n * UNIT
    expect(simulateRebalance(withFullOutput({ spentToday: spent, amountIn: 50n * UNIT })).ok).toBe(
      true,
    )
    expect(simulateRebalance(withFullOutput({ spentToday: spent, amountIn: 51n * UNIT }))).toEqual({
      ok: false,
      error: 'DailyCapExceeded',
    })
  })

  it('fails when the venue cannot pay the minimum', () => {
    const req = withFullOutput({ venue: PAIR })
    expect(simulateRebalance({ ...req, minOut: req.minOut + 1n })).toEqual({
      ok: false,
      error: 'ShortOutput',
    })
  })

  it('takes the full curve output from a Soroswap pair when min_out is lower', () => {
    const req = withFullOutput({ venue: PAIR })
    const result = simulateRebalance({ ...req, minOut: req.minOut - 1_000n })
    expect(result.ok && result.receipt.amountOut).toBe(req.minOut)
  })

  it('rejects a buy that pushes the spot past fair', () => {
    expect(
      simulateRebalance(
        withFullOutput({ amountIn: 3_000n * UNIT, terms: { ...TERMS, maxTradeQuote: 10n ** 20n } }),
      ),
    ).toEqual({
      ok: false,
      error: 'Overshoot',
    })
  })

  it('rejects a buy that prices worse than the band edge, fees included', () => {
    expect(
      simulateRebalance(withFullOutput({ reserves: pool(-60n), amountIn: 266n * UNIT })),
    ).toEqual({
      ok: false,
      error: 'ExecutionOutsideBand',
    })
  })

  it('accepts a sell toward fair and values the edge at fair hi', () => {
    const fair = { lo: EUR, hi: EUR + 1n }
    const req = withFullOutput({ reserves: pool(180n), side: 'sell', amountIn: 50n * UNIT, fair })
    const result = simulateRebalance(req)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.receipt.notional).toBe(notionalQuote('sell', 50n * UNIT, fair))
    expect(result.receipt.edge).toBe(payout('sell', 50n * UNIT, req.minOut, fair, TERMS).edge)
    expect(result.receipt.after.coin).toBe(
      POOL_COIN + 50n * UNIT - (50n * UNIT * 10n + BPS - 1n) / BPS / 2n,
    )
  })
})
