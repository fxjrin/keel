import { scValToNative } from '@stellar/stellar-sdk'
import { describe, expect, it } from 'vitest'
import { type Rules, keeperCap, mandateScVal, maxKeeperShare, rulesProblem } from './rules'

const POOL_FEE_BPS = 30
const RULES: Rules = {
  dailyCapQuote: 1_000_000_000n,
  maxTradeQuote: 500_000_000n,
  bandBps: 50,
  keeperShareBps: 2_000,
}

describe('maxKeeperShare', () => {
  it('never lets the share of the weekend band exceed the pool fee', () => {
    for (const bandBps of [50, 100, 200]) {
      const share = maxKeeperShare(bandBps, POOL_FEE_BPS)
      expect(share * bandBps * 2).toBeLessThanOrEqual(POOL_FEE_BPS * 10_000)
      expect((share + 1) * bandBps * 2).toBeGreaterThan(POOL_FEE_BPS * 10_000)
    }
  })
})

describe('rulesProblem', () => {
  it('accepts safe rules', () => {
    expect(rulesProblem(RULES, POOL_FEE_BPS)).toBeNull()
  })

  it('names what is wrong with rules the contract would refuse', () => {
    expect(rulesProblem({ ...RULES, dailyCapQuote: 0n }, POOL_FEE_BPS)).toContain('above zero')
    expect(rulesProblem({ ...RULES, maxTradeQuote: 2_000_000_000n }, POOL_FEE_BPS)).toContain(
      'larger than the daily budget',
    )
    expect(rulesProblem({ ...RULES, bandBps: 200 }, POOL_FEE_BPS)).toContain('too high')
  })
})

describe('mandateScVal', () => {
  it('encodes the chosen rules and what follows from them', () => {
    const contract = 'CCWGRVOAEYGWA6HBGSLHVNZY4WIYZ2GIBHFJG7Q4UHOPLT2OLTFIXU5A'
    const account = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'
    const feed = { oracle: contract, symbol: 'BRL' }
    const mandate = scValToNative(
      mandateScVal(RULES, {
        treasury: account,
        coin: contract,
        quote: contract,
        fxFeed: feed,
        quoteFeed: feed,
        venues: [{ kind: 'aquarius', address: contract }],
      }),
    ) as Record<string, unknown>
    expect(mandate).toMatchObject({
      treasury: account,
      band_bps: 50,
      weekend_band_bps: 100,
      daily_cap_quote: 1_000_000_000n,
      max_trade_quote: 500_000_000n,
      keeper_share_bps: 2_000,
      keeper_cap_quote: keeperCap(RULES),
      venues: [['AquariusCp', contract]],
    })
  })
})
