import { describe, expect, it } from 'vitest'
import { parseAmount, plainAmount } from './amounts'

describe('parseAmount', () => {
  it('reads what a person types', () => {
    expect(parseAmount('12.5')).toBe(125_000_000n)
    expect(parseAmount(' 7. ')).toBe(70_000_000n)
  })

  it('refuses anything that is not a plain amount', () => {
    for (const text of ['', '-1', '1e5', '1,000', 'abc', '0.12345678']) {
      expect(parseAmount(text)).toBeNull()
    }
  })
})

describe('plainAmount', () => {
  it('writes an amount the input can read back', () => {
    expect(plainAmount(12_345_678_912n)).toBe('1234.5678')
    expect(parseAmount(plainAmount(12_345_670_000n))).toBe(12_345_670_000n)
  })
})
