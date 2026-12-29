import { describe, expect, it } from 'vitest'
import { venueReplayFixture } from '@/fixtures/replay'
import { type Frame, gapPath, readingAt, stepPath, toWaterline, xOf, yOf } from './waterline'

const FRAME: Frame = { width: 100, height: 100, top: 1.1, bottom: 0.9 }

const replay = {
  ...venueReplayFixture('aqua-ngnc-usdc')!,
  series: [
    { t: '2026-12-12T00:00:00Z', observed_bps: -500, kept_bps: 0, band_bps: 50 },
    { t: '2026-12-12T00:01:00Z', observed_bps: -1000, kept_bps: 100, band_bps: 50 },
    { t: '2026-12-12T00:04:00Z', observed_bps: 0, kept_bps: 0, band_bps: 50 },
  ],
}

describe('toWaterline', () => {
  it('turns distances from fair into what one coin fetches', () => {
    const line = toWaterline(replay)!
    expect(line.points.map((point) => point.observed)).toEqual([0.95, 0.9, 1])
    expect(line.lowest).toEqual({ observed: 0.9, kept: 1 })
  })

  it('has nothing to draw without a span of time', () => {
    expect(toWaterline({ ...replay, series: replay.series.slice(0, 1) })).toBeNull()
  })
})

describe('readingAt', () => {
  it('holds each price until the next one and stays inside the window', () => {
    const line = toWaterline(replay)!
    expect(readingAt(line, line.start + 200).observed).toBe(0.9)
    expect(readingAt(line, line.start - 10).observed).toBe(0.95)
    expect(readingAt(line, line.end + 10).observed).toBe(1)
  })
})

describe('paths', () => {
  it('puts the real rate and the time window on the frame', () => {
    const line = toWaterline(replay)!
    expect(yOf(FRAME, 1)).toBeCloseTo(50)
    expect(xOf(line, FRAME, line.end)).toBe(100)
  })

  it('draws steps and closes the gap along the real rate', () => {
    const line = toWaterline(replay)!
    expect(stepPath(line, FRAME, 'observed')).toBe('M0.00 75.00H25.00V100.00H100.00V50.00')
    expect(gapPath(line, FRAME, 'observed')).toBe('M0.00 75.00H25.00V100.00H100.00V50.00V50.00H0Z')
  })
})
