import { describe, expect, it } from 'vitest'
import {
  coinName,
  currencyOfCoin,
  currencyPhrase,
  isOnPeg,
  meterPosition,
  offBy,
  offByText,
  priceVerdict,
  unitValue,
  unitValueText,
} from './peg'

describe('offByText', () => {
  it('states the gap as a percent with a direction word', () => {
    expect(offByText(-1084.22)).toBe('10.8% below')
    expect(offByText(449.32)).toBe('4.5% above')
    expect(offByText(-5462.08)).toBe('54.6% below')
    expect(offByText(-43.19)).toBe('0.4% below')
  })

  it('drops the direction when the gap rounds to zero', () => {
    expect(offBy(-4.9)).toEqual({ percent: '0.0%', direction: null })
    expect(offByText(0)).toBe('0.0%')
  })
})

describe('isOnPeg', () => {
  it('compares whole bps with the band in both directions', () => {
    expect(isOnPeg(-50.4, 50)).toBe(true)
    expect(isOnPeg(50.6, 50)).toBe(false)
    expect(isOnPeg(-1084, 50)).toBe(false)
  })
})

describe('names', () => {
  it('adds the issuer to shared coin codes', () => {
    expect(coinName('EURC', 'circle.com')).toBe('Circle EURC')
    expect(coinName('EURC', 'mykobo.co')).toBe('Mykobo EURC')
    expect(coinName('NGNC', 'ngnc.online')).toBe('NGNC')
    expect(coinName('tBRL', null)).toBe('tBRL')
  })

  it('names the currency a coin follows', () => {
    expect(currencyPhrase(currencyOfCoin('NGNC'))).toBe('the naira')
    expect(currencyPhrase(currencyOfCoin('XYZ'))).toBe('its real rate')
  })
})

describe('unitValueText', () => {
  it('states what one coin fetches in the currency it promises', () => {
    expect(unitValue(-1084.22)).toBeCloseTo(0.891578)
    expect(unitValueText(-1084.22, 'naira')).toBe('0.892 naira')
    expect(unitValueText(449.32, 'British pound')).toBe('1.045 British pound')
    expect(unitValueText(0, null)).toBe('1.000')
  })
})

describe('meterPosition', () => {
  it('puts the real rate in the middle and keeps the sign', () => {
    expect(meterPosition(0)).toBe(0)
    expect(meterPosition(-1_500)).toBe(-1)
    expect(meterPosition(375)).toBeCloseTo(0.5)
  })

  it('widens small gaps so a 1% range stays visible and stops at the ends', () => {
    expect(meterPosition(100)).toBeGreaterThan(0.25)
    expect(meterPosition(-9_000)).toBe(-1)
  })
})

describe('priceVerdict', () => {
  it('names the side of the real rate a price sits on', () => {
    expect(priceVerdict(-1_084, 50)).toBe('10.8% too cheap')
    expect(priceVerdict(449, 50)).toBe('4.5% too pricey')
    expect(priceVerdict(173_055, 50)).toBe('18.3x the real rate')
    expect(priceVerdict(-30, 50)).toBe('Fair price')
  })
})
