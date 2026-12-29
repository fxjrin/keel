import type { LinePoint } from './chart'

const HOUR = 3_600

const WINDOWS = [
  { label: 'last hour', seconds: HOUR },
  { label: 'last 6 hours', seconds: 6 * HOUR },
  { label: 'last 24 hours', seconds: 24 * HOUR },
  { label: 'last 3 days', seconds: 72 * HOUR },
  { label: 'last 7 days', seconds: 168 * HOUR },
] as const

const TRADES_IN_VIEW = 3

export type RecentWindow = (typeof WINDOWS)[number]

/** The shortest window that still holds the last few trades, so quiet days do not flatten them. */
export function recentWindow(tradeTimes: readonly number[], now: number): RecentWindow {
  const widest = WINDOWS[WINDOWS.length - 1] ?? WINDOWS[0]
  const oldest = [...tradeTimes]
    .sort((a, b) => b - a)
    .slice(0, TRADES_IN_VIEW)
    .at(-1)
  if (oldest === undefined) return widest
  return WINDOWS.find((w) => now - w.seconds <= oldest) ?? widest
}

/** Points from `start` on, opened with the value that was in force at that moment. */
export function pointsSince(points: readonly LinePoint[], start: number): LinePoint[] {
  const before = points.filter((p) => p.time <= start).at(-1)
  const after = points.filter((p) => p.time > start)
  return before ? [{ ...before, time: start }, ...after] : after
}
