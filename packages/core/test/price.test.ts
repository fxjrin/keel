import { describe, expect, it } from 'vitest'
import { PRICE_SCALE as P } from '../src/fixed.js'
import {
  activeBandBps,
  bandPrices,
  deviationBps,
  fairPrice,
  isWeekend,
  sideOf,
  spotPrice,
} from '../src/price.js'

const UNIT = 10_000_000n
const EUR = 107_040_000_000_000n
// A Friday 21:00:00 UTC, also used by the contract's tests
const FRIDAY_2100 = 1_797_627_600
const SUNDAY_2300 = FRIDAY_2100 + 2 * 86_400 + 2 * 3_600

describe('fairPrice', () => {
  it('divides the FX price by the quote price and keeps both roundings', () => {
    expect(fairPrice(EUR, P)).toEqual({ lo: EUR, hi: EUR })
    // the Lane A setup read: Reflector FX EUR over CEX USDC
    expect(fairPrice(EUR, 99_986_175_027_429n)).toEqual({
      lo: 107_054_800_296_776n,
      hi: 107_054_800_296_777n,
    })
  })

  it('rejects a zero or negative oracle price', () => {
    expect(() => fairPrice(0n, P)).toThrow(RangeError)
    expect(() => fairPrice(EUR, -1n)).toThrow(RangeError)
  })
})

describe('spotPrice and deviationBps', () => {
  it('report the reserve ratio at 14 decimals, rounded down', () => {
    expect(spotPrice({ coin: 3n * UNIT, quote: UNIT })).toBe(33_333_333_333_333n)
  })

  it('match the contract: signed and truncated toward zero', () => {
    const coin = 10_000_000n
    expect(deviationBps({ coin, quote: 10_511_328n }, EUR)).toBe(-180n)
    expect(deviationBps({ coin, quote: 10_704_000n }, EUR)).toBe(0n)
    expect(deviationBps({ coin, quote: 10_705_060n }, EUR)).toBe(0n)
    expect(deviationBps({ coin, quote: 10_702_940n }, EUR)).toBe(0n)
    expect(deviationBps({ coin, quote: 10_757_520n }, EUR)).toBe(50n)
    expect(deviationBps({ coin: 5n, quote: 5n }, P)).toBe(0n)
  })
})

describe('isWeekend and activeBandBps', () => {
  it('runs from Friday 21:00 to Sunday 23:00 UTC, as the contract does', () => {
    expect(isWeekend(FRIDAY_2100 - 1)).toBe(false)
    expect(isWeekend(FRIDAY_2100)).toBe(true)
    expect(isWeekend(FRIDAY_2100 + 86_400)).toBe(true)
    // Sunday 22:00, when FX trading reopens in winter
    expect(isWeekend(SUNDAY_2300 - 3_600)).toBe(true)
    expect(isWeekend(SUNDAY_2300 - 1)).toBe(true)
    expect(isWeekend(SUNDAY_2300)).toBe(false)
    expect(isWeekend(FRIDAY_2100 - 2 * 86_400)).toBe(false)
    expect(isWeekend(FRIDAY_2100 - 7 * 86_400)).toBe(true)
    expect(isWeekend(0)).toBe(false)
  })

  it('agrees with the calendar for a full week', () => {
    for (let t = FRIDAY_2100 - 3 * 86_400; t < FRIDAY_2100 + 5 * 86_400; t += 1_800) {
      const at = new Date(t * 1000)
      const day = at.getUTCDay()
      const hour = at.getUTCHours()
      const expected = (day === 5 && hour >= 21) || day === 6 || (day === 0 && hour < 23)
      expect(isWeekend(t), at.toISOString()).toBe(expected)
    }
  })

  it('picks the weekend band only inside the window', () => {
    expect(activeBandBps(FRIDAY_2100 - 1, 50n, 150n)).toBe(50n)
    expect(activeBandBps(FRIDAY_2100, 50n, 150n)).toBe(150n)
  })
})

describe('bandPrices and sideOf', () => {
  const fair = { lo: EUR, hi: EUR + 1n }

  it('round the buy limit down from lo and the sell limit up from hi', () => {
    expect(bandPrices(fair, 50n)).toEqual({
      buyLimit: 106_504_800_000_000n,
      sellLimit: 107_575_200_000_002n,
    })
  })

  it('allow a buy only below the band, a sell only above, and nothing on an edge', () => {
    const band = { buyLimit: 2n * P, sellLimit: 3n * P }
    expect(sideOf({ coin: 10n, quote: 19n }, band)).toBe('buy')
    expect(sideOf({ coin: 10n, quote: 20n }, band)).toBeUndefined()
    expect(sideOf({ coin: 10n, quote: 25n }, band)).toBeUndefined()
    expect(sideOf({ coin: 10n, quote: 30n }, band)).toBeUndefined()
    expect(sideOf({ coin: 10n, quote: 31n }, band)).toBe('sell')
  })
})
