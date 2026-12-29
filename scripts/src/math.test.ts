import { describe, expect, it } from 'vitest'
import {
  coinAtFair,
  deviationBps,
  fairPrice,
  formatUnits,
  parseUnits,
  quoteAtFair,
  sellToTarget,
  soroswapAmountOut,
  spotPrice,
} from './math.js'

const PUBLIC_PAIR = { usdc: 25_977_769_337n, eurc: 83_796_998n }
const FAIR_EUR = 107_055_711_246_507n

describe('fairPrice', () => {
  it('divides the coin USD price by the quote USD price at 14 decimals', () => {
    expect(fairPrice(17_631_993_036_395n, 99_985_324_233_220n)).toBe(17_634_581_046_381n)
    expect(fairPrice(107_040_000_000_000n, 99_985_324_233_220n)).toBe(FAIR_EUR)
  })
})

describe('amounts at fair', () => {
  it('converts between coin and quote amounts at the fair price', () => {
    expect(quoteAtFair(30_0000000n, FAIR_EUR)).toBe(32_1167133n)
    expect(coinAtFair(2_000_0000000n, 17_634_581_046_381n)).toBe(11_341_3525092n)
  })
})

describe('soroswapAmountOut', () => {
  it('matches router_get_amount_out on testnet, fee rounded up on the input', () => {
    expect(soroswapAmountOut(1_000_000_001n, PUBLIC_PAIR.eurc, PUBLIC_PAIR.usdc)).toBe(
      23_963_645_418n,
    )
    expect(soroswapAmountOut(333n, PUBLIC_PAIR.eurc, PUBLIC_PAIR.usdc)).toBe(102_922n)
  })

  it('returns zero for an empty input or an empty pool', () => {
    expect(soroswapAmountOut(0n, 10n, 10n)).toBe(0n)
    expect(soroswapAmountOut(10n, 0n, 10n)).toBe(0n)
  })
})

describe('spotPrice and deviationBps', () => {
  it('prices the base token in quote units and signs the gap to fair', () => {
    expect(spotPrice(2n, 3n)).toBe(150_000_000_000_000n)
    expect(deviationBps(101n, 100n)).toBe(100)
    expect(deviationBps(99n, 100n)).toBe(-100)
  })
})

describe('sellToTarget', () => {
  it('finds the smallest coin input that brings the pair price to the target', () => {
    const result = sellToTarget(PUBLIC_PAIR.eurc, PUBLIC_PAIR.usdc, FAIR_EUR)
    const after = spotPrice(PUBLIC_PAIR.eurc + result.amountIn, PUBLIC_PAIR.usdc - result.amountOut)
    expect(after <= FAIR_EUR).toBe(true)

    const smaller = result.amountIn - 1n
    const smallerOut = soroswapAmountOut(smaller, PUBLIC_PAIR.eurc, PUBLIC_PAIR.usdc)
    expect(spotPrice(PUBLIC_PAIR.eurc + smaller, PUBLIC_PAIR.usdc - smallerOut) > FAIR_EUR).toBe(
      true,
    )
    expect(result.amountIn / 10_000_000n).toBe(134n)
  })

  it('needs no input when the pair already trades at or below the target', () => {
    expect(sellToTarget(100n, 100n, 10n ** 14n)).toEqual({ amountIn: 0n, amountOut: 0n })
  })
})

describe('formatUnits', () => {
  it('prints a fixed-point amount with all its decimals', () => {
    expect(formatUnits(1_0000001n, 7)).toBe('1.0000001')
    expect(formatUnits(-5n, 7)).toBe('-0.0000005')
  })
})

describe('parseUnits', () => {
  it('reads whole and fractional amounts', () => {
    expect(parseUnits('12.5', 7)).toBe(12_5000000n)
    expect(parseUnits('3', 7)).toBe(3_0000000n)
  })

  it('rejects signs, exponents and extra decimals', () => {
    expect(() => parseUnits('-1', 7)).toThrow()
    expect(() => parseUnits('1e3', 7)).toThrow()
    expect(() => parseUnits('0.00000001', 7)).toThrow()
  })
})
