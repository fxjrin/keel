import { describe, expect, it } from 'vitest'
import {
  formatAge,
  formatAmount,
  formatBandPercent,
  formatHours,
  formatPercent,
  formatPercentCeil,
  formatBps,
  formatInteger,
  formatPrice,
  formatUnits,
  formatUsd,
  formatUsdAbout,
  formatUsdFine,
  middleTruncate,
} from './format'

describe('formatBps', () => {
  it('signs and groups whole basis points', () => {
    expect(formatBps(-1084.22)).toBe('-1,084')
    expect(formatBps(449.32)).toBe('+449')
    expect(formatBps(-5462.08)).toBe('-5,462')
  })

  it('rounds half away from zero', () => {
    expect(formatBps(12.5)).toBe('+13')
    expect(formatBps(-12.5)).toBe('-13')
  })

  it('prints zero without a sign, including values that round to zero', () => {
    expect(formatBps(0)).toBe('0')
    expect(formatBps(-0.4)).toBe('0')
    expect(formatBps(0.4)).toBe('0')
  })
})

describe('formatPrice with 14 decimals (Reflector)', () => {
  it('shows four decimals at or above one', () => {
    expect(formatPrice('106932850270174', 14)).toBe('1.0693')
    expect(formatPrice('127812744988393', 14)).toBe('1.2781')
    expect(formatPrice('100000000000000', 14)).toBe('1.0000')
  })

  it('shows four significant digits below one', () => {
    expect(formatPrice('72558559280', 14)).toBe('0.0007256')
    expect(formatPrice('611099387008', 14)).toBe('0.006111')
    expect(formatPrice('48543152230856', 14)).toBe('0.4854')
  })

  it('groups the whole part of large prices', () => {
    expect(formatPrice('123456789000000000', 14)).toBe('1,234.5679')
  })

  it('rounds up into the next digit', () => {
    expect(formatPrice('99999600000000', 14)).toBe('1.0000')
  })

  it('accepts bigint input', () => {
    expect(formatPrice(106932850270174n, 14)).toBe('1.0693')
  })

  it('prints zero plainly', () => {
    expect(formatPrice('0', 14)).toBe('0')
  })
})

describe('formatPrice with 7 decimals (token units)', () => {
  it('shows four decimals at or above one', () => {
    expect(formatPrice('10693285', 7)).toBe('1.0693')
  })

  it('shows four significant digits below one', () => {
    expect(formatPrice('6469', 7)).toBe('0.0006469')
  })

  it('never shows more digits than the token has', () => {
    expect(formatPrice('1', 7)).toBe('0.0000001')
    expect(formatPrice('12', 7)).toBe('0.0000012')
  })
})

describe('formatAmount', () => {
  it('prints 7-decimal token amounts with two decimals by default', () => {
    expect(formatAmount('25000000000', 7)).toBe('2,500.00')
    expect(formatAmount('34210763', 7)).toBe('3.42')
  })

  it('takes a custom number of fraction digits', () => {
    expect(formatAmount('34210763', 7, 4)).toBe('3.4211')
    expect(formatAmount('34210763', 7, 0)).toBe('3')
  })
})

describe('formatUsd', () => {
  it('prints cents below ten thousand dollars', () => {
    expect(formatUsd(0.43)).toBe('$0.43')
    expect(formatUsd(1455.16)).toBe('$1,455.16')
    expect(formatUsd(0)).toBe('$0.00')
  })

  it('drops cents from ten thousand dollars up', () => {
    expect(formatUsd(541471.5)).toBe('$541,472')
  })

  it('marks amounts below one cent instead of rounding them to zero', () => {
    expect(formatUsd(0.002)).toBe('<$0.01')
  })
})

describe('formatInteger', () => {
  it('groups thousands', () => {
    expect(formatInteger(66082357)).toBe('66,082,357')
    expect(formatInteger(0)).toBe('0')
  })
})

describe('formatAge', () => {
  it('picks the largest whole unit', () => {
    expect(formatAge(40)).toBe('40 s')
    expect(formatAge(259)).toBe('4 min')
    expect(formatAge(7200)).toBe('2 h')
    expect(formatAge(3 * 86400 + 5)).toBe('3 d')
  })

  it('never goes below zero when clocks disagree', () => {
    expect(formatAge(-3)).toBe('0 s')
  })
})

describe('middleTruncate', () => {
  it('keeps both ends of a contract id', () => {
    expect(middleTruncate('CBTGLCDJ2DFOZF7C73ITBACMNX2MFCT3ETJALUSYFACKQBTKIOLXXUQK')).toBe(
      'CBTGLC...XXUQK',
    )
  })

  it('leaves short strings alone', () => {
    expect(middleTruncate('GBPC')).toBe('GBPC')
  })
})

describe('formatPercent', () => {
  it('prints absolute percent with one decimal', () => {
    expect(formatPercent(-1084.22)).toBe('10.8%')
    expect(formatPercent(43.19)).toBe('0.4%')
    expect(formatPercent(0)).toBe('0.0%')
  })

  it('rounds up for claims about staying within a range', () => {
    expect(formatPercentCeil(-43.19)).toBe('0.5%')
    expect(formatPercentCeil(40)).toBe('0.4%')
  })

  it('prints band settings without trailing zeros', () => {
    expect(formatBandPercent(50)).toBe('0.5%')
    expect(formatBandPercent(100)).toBe('1%')
    expect(formatBandPercent(75)).toBe('0.75%')
  })
})

describe('formatUsdAbout and formatUsdFine', () => {
  it('rounds to whole dollars from $10 for sentences', () => {
    expect(formatUsdAbout(0.43)).toBe('$0.43')
    expect(formatUsdAbout(1455.16)).toBe('$1,455')
  })

  it('keeps sub-cent amounts readable', () => {
    expect(formatUsdFine(0.006747)).toBe('$0.0067')
    expect(formatUsdFine(0.060724)).toBe('$0.06')
    expect(formatUsdFine(0)).toBe('$0.00')
  })
})

describe('formatHours', () => {
  it('picks a unit and precision a person reads easily', () => {
    expect(formatHours(172.9164)).toBe('173 hours')
    expect(formatHours(9.5431)).toBe('9.5 hours')
    expect(formatHours(0.4889)).toBe('29 minutes')
  })
})

describe('formatUnits', () => {
  it('prints only the digits an amount needs', () => {
    expect(formatUnits('5000000000', 7)).toBe('500')
    expect(formatUnits('5000000', 7)).toBe('0.5')
    expect(formatUnits('100000', 7)).toBe('0.01')
    expect(formatUnits(12345678901n, 7)).toBe('1,234.5678901')
  })
})
