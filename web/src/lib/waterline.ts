import type { VenueReplay } from '@/api/types'
import { toSeconds } from './chart'
import { unitValue } from './peg'

export type Path = 'observed' | 'kept'

export interface WaterPoint {
  time: number
  /** What one coin fetched, in the currency it promises. */
  observed: number
  kept: number
}

export interface Waterline {
  points: readonly WaterPoint[]
  start: number
  end: number
  /** The lowest price on each path, in the promised currency. */
  lowest: Readonly<Record<Path, number>>
  trades: readonly number[]
}

export function toWaterline(replay: VenueReplay): Waterline | null {
  const points = replay.series.map((point) => ({
    time: toSeconds(point.t),
    observed: unitValue(point.observed_bps),
    kept: unitValue(point.kept_bps),
  }))
  const first = points[0]
  const last = points.at(-1)
  if (!first || !last || last.time <= first.time) return null
  const lowestOf = (path: Path): number => Math.min(...points.map((point) => point[path]))
  return {
    points,
    start: first.time,
    end: last.time,
    lowest: { observed: lowestOf('observed'), kept: lowestOf('kept') },
    trades: replay.interventions.map((trade) => toSeconds(trade.t)),
  }
}

/** The reading in force at `time`: each point holds until the next one. */
export function readingAt(line: Waterline, time: number): WaterPoint {
  const first = line.points[0]!
  return line.points.reduce((found, point) => (point.time <= time ? point : found), first)
}

export interface Frame {
  width: number
  height: number
  top: number
  bottom: number
}

export const xOf = (line: Waterline, frame: Frame, time: number): number =>
  ((time - line.start) / (line.end - line.start)) * frame.width

export const yOf = (frame: Frame, value: number): number =>
  ((frame.top - value) / (frame.top - frame.bottom)) * frame.height

const r = (value: number): string => value.toFixed(2)

/** SVG step path of one price line. */
export function stepPath(line: Waterline, frame: Frame, path: Path): string {
  return line.points
    .map((point, i) => {
      const x = r(xOf(line, frame, point.time))
      const y = r(yOf(frame, point[path]))
      return i === 0 ? `M${x} ${y}` : `H${x}V${y}`
    })
    .join('')
}

/** The step path closed along the real rate, so its area is the distance from fair. */
export function gapPath(line: Waterline, frame: Frame, path: Path): string {
  const surface = r(yOf(frame, 1))
  return `${stepPath(line, frame, path)}V${surface}H0Z`
}

/** One round dot per trade, sitting on the kept line. */
export function tradePath(line: Waterline, frame: Frame): string {
  return line.trades
    .map((time) => `M${r(xOf(line, frame, time))} ${r(yOf(frame, readingAt(line, time).kept))}h0`)
    .join('')
}
