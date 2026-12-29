import type { SeriesPoint } from '@/api/types'

export interface LinePoint {
  time: number
  value: number
}

/** Whole UTC seconds for an ISO time, or NaN when it does not parse. */
export const toSeconds = (iso: string): number => Math.floor(Date.parse(iso) / 1000)

/**
 * Turns timed values into chart points: whole UTC seconds, ascending, one per second.
 * When two points share a second the later one wins, as it is the newer reading.
 */
export function toPoints(items: readonly { time: number; value: number }[]): LinePoint[] {
  const bySecond = items.reduce(
    (acc, item) => (Number.isFinite(item.time) ? acc.set(item.time, item.value) : acc),
    new Map<number, number>(),
  )
  return [...bySecond.entries()].sort(([a], [b]) => a - b).map(([time, value]) => ({ time, value }))
}

export const toLinePoints = (points: readonly SeriesPoint[]): LinePoint[] =>
  toPoints(points.map((p) => ({ time: toSeconds(p.t), value: p.deviation_bps })))

export interface GridOptions {
  maxPoints: number
  minStep: number
}

const DEFAULT_GRID: GridOptions = { maxPoints: 800, minStep: 60 }

// Round steps keep grid times on whole minutes and hours, so the time axis labels read cleanly.
const NICE_STEPS = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600, 43200, 86400]

/** The smallest round step of at least minStep that keeps `span` within maxPoints steps. */
export function gridStep(span: number, options: GridOptions = DEFAULT_GRID): number {
  const { maxPoints, minStep } = options
  const wanted = Math.max(minStep, span / maxPoints)
  return NICE_STEPS.find((step) => step >= wanted) ?? Math.ceil(wanted / 86400) * 86400
}

/** Even times from `start` every `step` seconds, ending exactly on `end`. */
export function makeGrid(start: number, end: number, step: number): number[] {
  const count = Math.floor((end - start) / step) + 1
  const grid = Array.from({ length: Math.max(count, 1) }, (_, i) => start + i * step)
  return grid.at(-1) === end || end < start ? grid : [...grid, end]
}

export type Sampling = 'hold' | 'extreme'

/**
 * Samples a step series (each value holds until the next point) onto `grid`, which the chart
 * spaces evenly. `hold` takes the value in force at each grid time; `extreme` takes the value
 * furthest from zero within the step, so a dip shorter than a step still shows. Grid times
 * before the first point are left out.
 */
export function sampleOnGrid(
  points: readonly LinePoint[],
  grid: readonly number[],
  sampling: Sampling,
): LinePoint[] {
  const first = points[0]
  if (!first) return []
  let cursor = 0 // points and grid both ascend, so one forward pass finds each value
  return grid.flatMap((time, i) => {
    const next = grid[i + 1] ?? Infinity
    if (next <= first.time && time < first.time) return []
    while ((points[cursor + 1]?.time ?? Infinity) <= time) cursor += 1
    const held = time < first.time ? first.value : (points[cursor]?.value ?? first.value)
    if (sampling === 'hold') return [{ time, value: held }]
    let value = held
    for (let j = cursor + 1; (points[j]?.time ?? Infinity) < next; j += 1) {
      const candidate = points[j]?.value ?? value
      if (Math.abs(candidate) > Math.abs(value)) value = candidate
    }
    return [{ time, value }]
  })
}

/** The grid time whose step contains `time`. */
export function snapToGrid(time: number, grid: readonly number[]): number | null {
  return grid.reduce<number | null>((found, t) => (t <= time ? t : found), null)
}
