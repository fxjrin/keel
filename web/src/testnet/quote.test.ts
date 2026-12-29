import { describe, expect, it } from 'vitest'
import { type Priced, quoteTrade, sizeToMove } from './quote'

const SOROSWAP = { kind: 'soroswap' } as const
const POOL: Priced = {
  reserves: { coin: 100_000_000_000n, quote: 20_000_000_000n },
  fair: 20_000_000_000_000n,
}

describe('sizeToMove', () => {
  it('leaves the pool as far off the real rate as asked', () => {
    const up = sizeToMove(SOROSWAP, POOL, 'buy', 250)
    const down = sizeToMove(SOROSWAP, POOL, 'sell', 250)
    expect(quoteTrade(SOROSWAP, POOL, 'buy', up).afterBps).toBeCloseTo(250, -1)
    expect(quoteTrade(SOROSWAP, POOL, 'sell', down).afterBps).toBeCloseTo(-250, -1)
  })

  it('asks for nothing when the pool is already past that point', () => {
    const cheap = { ...POOL, fair: POOL.fair * 2n }
    expect(sizeToMove(SOROSWAP, cheap, 'sell', 250)).toBe(0n)
  })
})

describe('quoteTrade', () => {
  it('pays out less than the spot price because of the fee and the price move', () => {
    const { amountOut } = quoteTrade(SOROSWAP, POOL, 'buy', 100_000_000n)
    expect(amountOut).toBeGreaterThan(490_000_000n)
    expect(amountOut).toBeLessThan(500_000_000n)
  })
})
