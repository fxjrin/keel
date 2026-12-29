import { describe, expect, it } from 'vitest'
import {
  type CpPool,
  amountToFair,
  deviationBps,
  fairPrice,
  formatFixed,
  isFxWeekend,
  spotPrice,
} from '../src/math.js'

const UNIT = 10_000_000n // 7-decimal token

// Reflector FX NGN and CEX USDC lastprice, and the Aquarius NGNC/USDC reserves, read together.
const NGN_USD = 72_585_253_157n // 0.00072585253157 USD per NGN
const USDC_USD = 100_038_875_474_580n // 1.0003887547458 USD per USDC
const NGNC_RESERVE = 111_260_106_577n // 11,126.0106577 NGNC
const USDC_RESERVE = 71_975_928n // 7.1975928 USDC

describe('fairPrice', () => {
  it('divides the coin FX price by the quote CEX price, keeping 14 decimals', () => {
    expect(fairPrice(107_000_000_000_000n, 100_000_000_000_000n)).toBe(107_000_000_000_000n)
    expect(fairPrice(NGN_USD, USDC_USD)).toBe(72_557_046_260n)
  })

  it('rejects a zero or negative oracle price', () => {
    expect(() => fairPrice(0n, USDC_USD)).toThrow(RangeError)
    expect(() => fairPrice(NGN_USD, -1n)).toThrow(RangeError)
  })
})

describe('spotPrice', () => {
  it('expresses 7-decimal reserves as a 14-decimal quote-per-coin price', () => {
    expect(spotPrice(NGNC_RESERVE, USDC_RESERVE, 7, 7)).toBe(64_691_586_422n)
    expect(spotPrice(2n * UNIT, 3n * UNIT, 7, 7)).toBe(150_000_000_000_000n)
  })

  it('adjusts for tokens with different decimals', () => {
    // 2 coins at 7 decimals against 3 quote at 6 decimals is still 1.5 quote per coin.
    expect(spotPrice(2n * UNIT, 3_000_000n, 7, 6)).toBe(150_000_000_000_000n)
    expect(spotPrice(2_000_000n, 3n * UNIT, 6, 7)).toBe(150_000_000_000_000n)
  })
})

describe('deviationBps', () => {
  it('matches the NGNC/USDC Aquarius gap read on mainnet', () => {
    const fair = fairPrice(NGN_USD, USDC_USD)
    const spot = spotPrice(NGNC_RESERVE, USDC_RESERVE, 7, 7)
    expect(deviationBps(spot, fair)).toBe(-1084.04)
  })

  it('is signed and rounds half away from zero at 0.01 bps', () => {
    expect(deviationBps(101n * 10n ** 12n, 100n * 10n ** 12n)).toBe(100)
    expect(deviationBps(99n * 10n ** 12n, 100n * 10n ** 12n)).toBe(-100)
    expect(deviationBps(1_000_005_000n, 1_000_000_000n)).toBe(0.05)
    expect(deviationBps(1_000_000_500_000n, 1_000_000_000_000n)).toBe(0.01) // 0.005 rounds up
    expect(deviationBps(999_999_500_000n, 1_000_000_000_000n)).toBe(-0.01)
    expect(deviationBps(1_000_000_490_000n, 1_000_000_000_000n)).toBe(0)
  })
})

describe('formatFixed', () => {
  it('prints exact decimals without trailing zeros', () => {
    expect(formatFixed(72_557_046_260n, 14)).toBe('0.0007255704626')
    expect(formatFixed(150_000_000_000_000n, 14)).toBe('1.5')
    expect(formatFixed(-5n, 2)).toBe('-0.05')
    expect(formatFixed(0n, 7)).toBe('0')
  })
})

/** Integer swap as Aquarius and Soroswap run it: fee rounded up on the input, output floored. */
function swap(
  reserves: { coin: bigint; quote: bigint },
  input: 'coin' | 'quote',
  amountIn: bigint,
  feeBps: bigint,
  protocolShareBps: bigint,
): { coin: bigint; quote: bigint } {
  const fee = (amountIn * feeBps + 9_999n) / 10_000n
  const protocolFee = (fee * protocolShareBps) / 10_000n
  const [rIn, rOut] =
    input === 'quote' ? [reserves.quote, reserves.coin] : [reserves.coin, reserves.quote]
  const out = (rOut * (amountIn - fee)) / (rIn + amountIn - fee)
  const nextIn = rIn + amountIn - protocolFee
  const nextOut = rOut - out
  return input === 'quote' ? { coin: nextOut, quote: nextIn } : { coin: nextIn, quote: nextOut }
}

const units = (amount: number): bigint => BigInt(Math.round(amount * 1e7))

describe('amountToFair', () => {
  const fair = Number(fairPrice(NGN_USD, USDC_USD)) / 1e14
  const aquarius: CpPool = {
    reserveCoin: Number(NGNC_RESERVE) / 1e7,
    reserveQuote: Number(USDC_RESERVE) / 1e7,
    feeBps: 10,
    protocolShareBps: 5_000,
  }

  it('sizes a buy that lands the Aquarius pool on fair after its fee', () => {
    const result = amountToFair(aquarius, fair)
    expect(result.side).toBe('buy')
    const after = swap(
      { coin: NGNC_RESERVE, quote: USDC_RESERVE },
      'quote',
      units(result.amountIn),
      10n,
      5_000n,
    )
    const spot = spotPrice(after.coin, after.quote, 7, 7)
    expect(Math.abs(deviationBps(spot, fairPrice(NGN_USD, USDC_USD)))).toBeLessThan(0.5)
    expect(result.amountIn).toBeCloseTo(0.4253, 4)
  })

  it('sizes a sell for a pool above fair, with the whole fee kept as on Soroswap', () => {
    const pool: CpPool = {
      reserveCoin: 1_000,
      reserveQuote: 1_100,
      feeBps: 30,
      protocolShareBps: 0,
    }
    const result = amountToFair(pool, 1)
    expect(result.side).toBe('sell')
    const after = swap(
      { coin: 1_000n * UNIT, quote: 1_100n * UNIT },
      'coin',
      units(result.amountIn),
      30n,
      0n,
    )
    const spot = spotPrice(after.coin, after.quote, 7, 7)
    expect(Math.abs(deviationBps(spot, 100_000_000_000_000n))).toBeLessThan(0.5)
  })

  it('needs a larger input when the pool charges a fee', () => {
    const free = amountToFair({ ...aquarius, feeBps: 0 }, fair)
    const fee30 = amountToFair({ ...aquarius, feeBps: 30, protocolShareBps: 0 }, fair)
    expect(fee30.amountIn).toBeGreaterThan(free.amountIn)
    // Without a fee the closed form reduces to sqrt(fair * x * y) - y.
    const { reserveCoin: x, reserveQuote: y } = aquarius
    expect(free.amountIn).toBeCloseTo(Math.sqrt(fair * x * y) - y, 9)
  })

  it('returns no trade when the pool already sits on fair', () => {
    expect(amountToFair({ ...aquarius, reserveQuote: 2, reserveCoin: 2 }, 1)).toEqual({
      side: 'none',
      amountIn: 0,
    })
  })
})

describe('isFxWeekend', () => {
  it('covers Friday 21:00 to Sunday 21:00 UTC', () => {
    expect(isFxWeekend(new Date('2026-12-18T20:59:00Z'))).toBe(false) // Friday
    expect(isFxWeekend(new Date('2026-12-18T21:00:00Z'))).toBe(true)
    expect(isFxWeekend(new Date('2026-12-19T12:00:00Z'))).toBe(true) // Saturday
    expect(isFxWeekend(new Date('2026-12-20T20:59:00Z'))).toBe(true) // Sunday
    expect(isFxWeekend(new Date('2026-12-20T21:00:00Z'))).toBe(false)
    expect(isFxWeekend(new Date('2026-12-21T09:00:00Z'))).toBe(false) // Monday
  })
})
