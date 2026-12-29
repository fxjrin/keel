// Test and development fixture only. It is never bundled into production builds.
// Shaped like GET /series/:venue; the line is generated from a fixed seed and ends at the
// deviation in the desk fixture, so the chart and the table agree.
import type { SeriesPoint, VenueSeries } from '@/api/types'
import { deskFixture } from './desk'

const STEP_MS = 2 * 3_600_000
const STEPS = 7 * 12
const LEDGERS_PER_STEP = 1_440

export function mulberry32(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const seedOf = (text: string): number =>
  [...text].reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619), 2166136261)

const round2 = (value: number): number => Math.round(value * 100) / 100

/** Deviation path walked backwards from `end`, with a few step changes where trades would land. */
function walk(end: number, random: () => number): number[] {
  const swing = Math.max(6, Math.abs(end) * 0.03)
  return Array.from({ length: STEPS }).reduce<number[]>(
    (path) => {
      const previous = path[0] ?? end
      const jump = random() < 0.08 ? (random() - 0.5) * swing * 6 : 0
      return [previous + (random() - 0.5) * swing + jump, ...path]
    },
    [end],
  )
}

export function seriesFixture(venueId: string, now: Date): VenueSeries | null {
  const row = deskFixture(now).rows.find((r) => r.venue_id === venueId)
  if (!row) return null
  const base = { venue: row.venue_id, label: row.venue, coin: row.coin, quote: row.quote }
  if (row.fair === null || row.deviation_bps === null) return { ...base, line: [], trades: [] }
  const fair = row.fair
  const path = walk(row.deviation_bps, mulberry32(seedOf(venueId)))
  const last = path.length - 1
  const line: SeriesPoint[] = path.map((deviation, i) => ({
    t: new Date(Date.parse(row.updated_at) - (last - i) * STEP_MS).toISOString(),
    ledger: row.last_ledger - (last - i) * LEDGERS_PER_STEP,
    spot: fair * (1 + deviation / 10_000),
    fair,
    deviation_bps: round2(deviation),
  }))
  return { ...base, line, trades: [] }
}
