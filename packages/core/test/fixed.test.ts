import { describe, expect, it } from 'vitest'
import { formatUnits, isqrt, mulDivCeil, mulDivFloor } from '../src/fixed.js'

describe('mulDivFloor and mulDivCeil', () => {
  it('round down and up like the contract, including negative products', () => {
    expect(mulDivFloor(7n, 3n, 2n)).toBe(10n)
    expect(mulDivCeil(7n, 3n, 2n)).toBe(11n)
    expect(mulDivFloor(6n, 3n, 2n)).toBe(9n)
    expect(mulDivCeil(6n, 3n, 2n)).toBe(9n)
    expect(mulDivFloor(-7n, 3n, 2n)).toBe(-11n)
    expect(mulDivCeil(-7n, 3n, 2n)).toBe(-10n)
  })

  it('reject a zero or negative divisor', () => {
    expect(() => mulDivFloor(1n, 1n, 0n)).toThrow(RangeError)
    expect(() => mulDivCeil(1n, 1n, -2n)).toThrow(RangeError)
  })
})

describe('isqrt', () => {
  it('returns the floor square root of small and huge values', () => {
    expect([0n, 1n, 2n, 3n, 4n, 15n, 16n, 17n].map(isqrt)).toEqual([0n, 1n, 1n, 1n, 2n, 3n, 4n, 4n])
    const root = 123_456_789_012_345_678_901_234_567_890n
    expect(isqrt(root * root)).toBe(root)
    expect(isqrt(root * root - 1n)).toBe(root - 1n)
    expect(isqrt(root * root + 2n * root)).toBe(root)
  })

  it('rejects a negative value', () => {
    expect(() => isqrt(-1n)).toThrow(RangeError)
  })
})

describe('formatUnits', () => {
  it('prints every decimal of a 7-decimal amount', () => {
    expect(formatUnits(123_456_789n, 7)).toBe('12.3456789')
    expect(formatUnits(5n, 7)).toBe('0.0000005')
    expect(formatUnits(-10_000_000n, 7)).toBe('-1.0000000')
    expect(formatUnits(42n, 0)).toBe('42')
  })
})
