import { describe, expect, it } from 'vitest'
import { pointsSince, recentWindow } from './recent'

const NOW = 1_000_000
const HOUR = 3_600

describe('recentWindow', () => {
  it('zooms in on a busy hour after quiet days', () => {
    const trades = [NOW - 90 * HOUR, NOW - 900, NOW - 600, NOW - 60]
    expect(recentWindow(trades, NOW).label).toBe('last hour')
  })

  it('widens until the last trades fit', () => {
    expect(recentWindow([NOW - 5 * HOUR, NOW - 60], NOW).label).toBe('last 6 hours')
  })

  it('shows the full week without trades', () => {
    expect(recentWindow([], NOW).label).toBe('last 7 days')
  })
})

describe('pointsSince', () => {
  it('opens with the value in force at the start', () => {
    const points = [
      { time: 10, value: 1 },
      { time: 20, value: 2 },
      { time: 40, value: 3 },
    ]
    expect(pointsSince(points, 30)).toEqual([
      { time: 30, value: 2 },
      { time: 40, value: 3 },
    ])
  })
})
