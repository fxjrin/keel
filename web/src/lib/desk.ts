import type { DeskRow } from '@/api/types'
import { isOnPeg } from './peg'

export const BAND_BPS = 50
// Two Reflector rounds of 300 s; one missed round is normal publishing delay, two is not.
export const ORACLE_MAX_AGE_S = 600
export const SOURCE_GAP_LIMIT_BPS = 75
export const STALE_SNAPSHOT_MS = 5 * 60_000

export type RowStatus =
  | { kind: 'on-peg' }
  | { kind: 'off-peg'; direction: 'above' | 'below' }
  | { kind: 'no-fair' }
  | { kind: 'no-spot' }
  | { kind: 'oracle-stale'; ageS: number }
  | { kind: 'source-gap'; gapBps: number }

export function rowStatus(row: DeskRow): RowStatus {
  if (row.spot === null) return { kind: 'no-spot' }
  if (row.fair === null || row.deviation_bps === null) return { kind: 'no-fair' }
  if (row.oracle_age_s !== null && row.oracle_age_s > ORACLE_MAX_AGE_S) {
    return { kind: 'oracle-stale', ageS: row.oracle_age_s }
  }
  if (row.source_gap_bps !== null && Math.abs(row.source_gap_bps) > SOURCE_GAP_LIMIT_BPS) {
    return { kind: 'source-gap', gapBps: row.source_gap_bps }
  }
  if (isOnPeg(row.deviation_bps, BAND_BPS)) return { kind: 'on-peg' }
  return { kind: 'off-peg', direction: row.deviation_bps > 0 ? 'above' : 'below' }
}

export function isSnapshotStale(updatedAt: string, now: number): boolean {
  return now - Date.parse(updatedAt) > STALE_SNAPSHOT_MS
}

const VENUE_NAMES: Readonly<Record<string, string>> = {
  'aquarius-cp': 'Aquarius',
  'aquarius-stable': 'Aquarius stable',
  'aquarius-concentrated': 'Aquarius concentrated',
  soroswap: 'Soroswap',
}

export function venueName(kind: string): string {
  return VENUE_NAMES[kind] ?? kind
}

export const isConstantProduct = (kind: string): boolean =>
  kind === 'aquarius-cp' || kind === 'soroswap'

export interface Highlights {
  /** The furthest off-peg pool. */
  worst: DeskRow | null
  /** The deepest pool on peg, for comparison. */
  healthy: DeskRow | null
}

// Only pools quoted in USDC have a Reflector price on both sides, so only they lead the page.
/** USDC pools whose price follows from reserves alone, so the gap reads the same everywhere. */
export const isHeadlineCandidate = (row: DeskRow): boolean =>
  row.quote === 'USDC' && isConstantProduct(row.venue_kind) && row.deviation_bps !== null

export function highlights(rows: readonly DeskRow[]): Highlights {
  const candidates = rows.filter(isHeadlineCandidate)
  const worst = candidates
    .filter((row) => rowStatus(row).kind === 'off-peg')
    .reduce<DeskRow | null>(
      (best, row) =>
        best === null || Math.abs(row.deviation_bps ?? 0) > Math.abs(best.deviation_bps ?? 0)
          ? row
          : best,
      null,
    )
  const healthy = candidates
    .filter((row) => rowStatus(row).kind === 'on-peg' && row.tvl_usd !== null)
    .reduce<DeskRow | null>(
      (best, row) => (best === null || (row.tvl_usd ?? 0) > (best.tvl_usd ?? 0) ? row : best),
      null,
    )
  return { worst, healthy }
}

export type SortKey = 'coin' | 'venue' | 'fair' | 'spot' | 'deviation' | 'toFair' | 'tvl' | 'trades'

export interface Sort {
  key: SortKey
  dir: 'asc' | 'desc'
}

export const DEFAULT_SORT: Sort = { key: 'deviation', dir: 'desc' }

const SORT_VALUE: Readonly<Record<SortKey, (row: DeskRow) => number | string | null>> = {
  coin: (row) => row.coin,
  venue: (row) => venueName(row.venue_kind),
  fair: (row) => row.fair,
  spot: (row) => row.spot,
  deviation: (row) => (row.deviation_bps === null ? null : Math.abs(row.deviation_bps)),
  toFair: (row) => row.dollars_to_fair,
  tvl: (row) => row.tvl_usd,
  trades: (row) => row.trades_7d,
}

const TEXT_KEYS: ReadonlySet<SortKey> = new Set(['coin', 'venue'])

function compareValues(a: number | string, b: number | string): number {
  if (typeof a === 'string' || typeof b === 'string') return String(a).localeCompare(String(b))
  return a - b
}

/** Returns a sorted copy; rows without a value stay last whichever way the column sorts. */
export function sortRows(rows: readonly DeskRow[], sort: Sort): DeskRow[] {
  const value = SORT_VALUE[sort.key]
  const sign = sort.dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const va = value(a)
    const vb = value(b)
    if (va === null || vb === null) {
      if (va === vb) return a.venue_id.localeCompare(b.venue_id)
      return va === null ? 1 : -1
    }
    return sign * compareValues(va, vb) || a.venue_id.localeCompare(b.venue_id)
  })
}

export function nextSort(current: Sort, key: SortKey): Sort {
  if (current.key === key) return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
  return { key, dir: TEXT_KEYS.has(key) ? 'asc' : 'desc' }
}
