import { describe, expect, it } from 'vitest'
import type { SeriesPoint } from '@/api/types'
import { gridStep, makeGrid, sampleOnGrid, snapToGrid, toLinePoints } from './chart'

const point = (t: string, deviation_bps: number): SeriesPoint => ({
  t,
  ledger: 1,
  spot: 1,
  fair: 1,
  deviation_bps,
})

describe('toLinePoints', () => {
  it('converts ISO times with and without milliseconds to whole seconds', () => {
    expect(
      toLinePoints([
        point('2026-12-13T08:34:00Z', -857.57),
        point('2026-12-19T17:59:19.964Z', -1084.22),
      ]),
    ).toEqual([
      { time: 1797150840, value: -857.57 },
      { time: 1797703159, value: -1084.22 },
    ])
  })

  it('keeps the later reading when two points share a second', () => {
    expect(
      toLinePoints([point('2026-12-19T17:59:19.100Z', 1), point('2026-12-19T17:59:19.900Z', 2)]),
    ).toEqual([{ time: 1797703159, value: 2 }])
  })

  it('sorts out-of-order points and drops unreadable times', () => {
    expect(
      toLinePoints([
        point('2026-12-19T18:00:00Z', 2),
        point('bad', 9),
        point('2026-12-19T17:00:00Z', 1),
      ]),
    ).toEqual([
      { time: 1797699600, value: 1 },
      { time: 1797703200, value: 2 },
    ])
  })
})

const at = (time: number, value: number) => ({ time, value })

describe('makeGrid', () => {
  it('ends exactly on the last time', () => {
    expect(makeGrid(0, 250, 100)).toEqual([0, 100, 200, 250])
    expect(makeGrid(0, 300, 100)).toEqual([0, 100, 200, 300])
  })
})

describe('sampleOnGrid', () => {
  it('holds each value until the next change', () => {
    expect(sampleOnGrid([at(0, 1), at(150, 2), at(300, 3)], [0, 100, 200, 300], 'hold')).toEqual([
      at(0, 1),
      at(100, 1),
      at(200, 2),
      at(300, 3),
    ])
  })

  it('keeps a dip shorter than one step when sampling extremes', () => {
    const points = [at(0, -10), at(110, -180), at(125, -9)]
    expect(sampleOnGrid(points, [0, 100, 200], 'hold')).toEqual([
      at(0, -10),
      at(100, -10),
      at(200, -9),
    ])
    expect(sampleOnGrid(points, [0, 100, 200], 'extreme')).toEqual([
      at(0, -10),
      at(100, -180),
      at(200, -9),
    ])
  })

  it('leaves out grid steps that end before the first point', () => {
    expect(sampleOnGrid([at(250, 5)], [0, 100, 200, 300], 'hold')).toEqual([at(200, 5), at(300, 5)])
    expect(sampleOnGrid([], [0, 100], 'hold')).toEqual([])
  })
})

describe('snapToGrid', () => {
  it('finds the step that contains a time', () => {
    expect(snapToGrid(150, [0, 100, 200])).toBe(100)
    expect(snapToGrid(-5, [0, 100])).toBeNull()
  })
})

describe('gridStep', () => {
  it('keeps a week under the point budget on a round step', () => {
    expect(gridStep(7 * 86400)).toBe(900)
    expect(gridStep(3 * 3600, { maxPoints: 1500, minStep: 5 })).toBe(10)
  })

  it('never goes below the minimum step', () => {
    expect(gridStep(300)).toBe(60)
    expect(gridStep(600, { maxPoints: 1500, minStep: 5 })).toBe(5)
  })
})
