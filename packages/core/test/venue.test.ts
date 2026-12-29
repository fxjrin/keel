import { describe, expect, it } from 'vitest'
import { amountOut, fill, trade, venueFeeBps, type VenueModel } from '../src/venue.js'

const soroswap: VenueModel = { kind: 'soroswap' }
const aquarius30: VenueModel = { kind: 'aquarius', feeBps: 30n }

// testnet Circle USDC/XLM Aquarius pool (fee 30) before a 1 XLM -> USDC swap that paid 0.6455531
const XLM_RESERVE = 27_216_841_011_900n
const USDC_RESERVE = 17_622_791_887_791n

describe('amountOut', () => {
  it('reproduces a testnet Aquarius swap to the unit', () => {
    expect(amountOut(aquarius30, XLM_RESERVE, USDC_RESERVE, 10_000_000n)).toBe(6_455_531n)
  })

  it('rounds the Soroswap fee up on the input: ceil(in * 3 / 1000)', () => {
    // 1001 in pays a fee of 4, not 3.003, so 997 reaches the curve
    expect(amountOut(soroswap, 1_000_000n, 1_000_000n, 1_001n)).toBe(
      (1_000_000n * 997n) / (1_000_000n + 997n),
    )
    expect(amountOut(soroswap, 1_000_000n, 1_000_000n, 1_000n)).toBe(
      (1_000_000n * 997n) / (1_000_000n + 997n),
    )
  })

  it('pays nothing for no input or an empty side', () => {
    expect(amountOut(soroswap, 1_000n, 1_000n, 0n)).toBe(0n)
    expect(amountOut(soroswap, 0n, 1_000n, 10n)).toBe(0n)
    expect(amountOut(aquarius30, 1_000n, 0n, 10n)).toBe(0n)
  })
})

describe('trade', () => {
  it('keeps half of the Aquarius fee out of the reserves', () => {
    // coin = USDC, quote = XLM here, so paying XLM in is a buy of the coin
    const result = trade(aquarius30, { coin: USDC_RESERVE, quote: XLM_RESERVE }, 'buy', 10_000_000n)
    expect(result).toEqual({
      out: 6_455_531n,
      after: { coin: 17_622_785_432_260n, quote: 27_216_850_996_900n },
    })
  })

  it('keeps the whole Soroswap input in the reserves, on both sides', () => {
    const reserves = { coin: 5_000_000n, quote: 9_000_000n }
    const buy = trade(soroswap, reserves, 'buy', 100_000n)
    expect(buy.after).toEqual({ coin: 5_000_000n - buy.out, quote: 9_100_000n })
    const sell = trade(soroswap, reserves, 'sell', 100_000n)
    expect(sell.after).toEqual({ coin: 5_100_000n, quote: 9_000_000n - sell.out })
    expect(sell.out).toBe(amountOut(soroswap, 5_000_000n, 9_000_000n, 100_000n))
  })
})

describe('fill', () => {
  const reserves = { coin: 5_000_000n, quote: 9_000_000n }

  it('pays the full output on both venues when the minimum is lower', () => {
    for (const venue of [soroswap, aquarius30]) {
      const full = trade(venue, reserves, 'sell', 100_000n)
      expect(fill(venue, reserves, 'sell', 100_000n, full.out - 10n)).toEqual(full)
      expect(fill(venue, reserves, 'sell', 100_000n, full.out)).toEqual(full)
    }
  })

  it('refuses a minimum above the output or a non-positive input', () => {
    const full = trade(soroswap, reserves, 'buy', 100_000n)
    expect(fill(soroswap, reserves, 'buy', 100_000n, full.out + 1n)).toBeUndefined()
    expect(fill(aquarius30, reserves, 'buy', 0n, 0n)).toBeUndefined()
  })
})

describe('venueFeeBps', () => {
  it('is 30 for Soroswap and the pool fee for Aquarius', () => {
    expect(venueFeeBps(soroswap)).toBe(30n)
    expect(venueFeeBps({ kind: 'aquarius', feeBps: 10n })).toBe(10n)
  })
})
