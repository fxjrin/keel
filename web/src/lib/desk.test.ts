import { describe, expect, it } from 'vitest'
import type { DeskRow } from '@/api/types'
import {
  DEFAULT_SORT,
  highlights,
  isSnapshotStale,
  nextSort,
  rowStatus,
  sortRows,
  venueName,
} from './desk'

function row(overrides: Partial<DeskRow> & Pick<DeskRow, 'venue_id'>): DeskRow {
  return {
    venue: 'Aquarius NGNC/USDC',
    venue_kind: 'aquarius-cp',
    pool: 'CBTGLCDJ2DFOZF7C73ITBACMNX2MFCT3ETJALUSYFACKQBTKIOLXXUQK',
    coin: 'NGNC',
    coin_issuer: 'GASBV6W7GGED66MXEVC7YZHTWWYMSVYEY35USF2HJZBLABLYIFQGXZY6',
    coin_domain: 'ngnc.online',
    quote: 'USDC',
    fee_bps: 10,
    fair: 0.0007255855928,
    spot: 0.00064691586422,
    deviation_bps: -1084.22,
    fair_e14: '72558559280',
    spot_e14: '64691586422',
    reserves: { coin: 11000, quote: 7.1 },
    tvl_usd: 15.28,
    dollars_to_fair: 0.43,
    side_to_fair: 'buy',
    source_gap_bps: null,
    oracle_age_s: 259,
    weekend: false,
    sdex: null,
    trades_7d: 62,
    last_trade_at: '2026-12-19T10:16:59Z',
    last_ledger: 66082357,
    updated_at: '2026-12-19T17:59:19.964Z',
    notes: [],
    ...overrides,
  }
}

const ids = (rows: readonly DeskRow[]): string[] => rows.map((r) => r.venue_id)

describe('sortRows', () => {
  const rows = [
    row({ venue_id: 'eurc', coin: 'EURC', deviation_bps: -43.19, trades_7d: 144 }),
    row({ venue_id: 'gbpc', coin: 'GBPC', deviation_bps: 449.32, trades_7d: 0 }),
    row({ venue_id: 'aqua', coin: 'NGNC', fair: null, deviation_bps: null, trades_7d: 26 }),
    row({ venue_id: 'ngnc', coin: 'NGNC', deviation_bps: -1084.22, trades_7d: 62 }),
  ]

  it('sorts by absolute deviation, largest first, by default', () => {
    expect(ids(sortRows(rows, DEFAULT_SORT))).toEqual(['ngnc', 'gbpc', 'eurc', 'aqua'])
  })

  it('keeps rows without a value last in both directions', () => {
    expect(ids(sortRows(rows, { key: 'deviation', dir: 'asc' }))).toEqual([
      'eurc',
      'gbpc',
      'ngnc',
      'aqua',
    ])
  })

  it('sorts numbers and text columns', () => {
    expect(ids(sortRows(rows, { key: 'trades', dir: 'desc' }))).toEqual([
      'eurc',
      'ngnc',
      'aqua',
      'gbpc',
    ])
    expect(ids(sortRows(rows, { key: 'coin', dir: 'asc' }))).toEqual([
      'eurc',
      'gbpc',
      'aqua',
      'ngnc',
    ])
  })

  it('does not reorder the input array', () => {
    const before = ids(rows)
    sortRows(rows, DEFAULT_SORT)
    expect(ids(rows)).toEqual(before)
  })
})

describe('nextSort', () => {
  it('flips direction on the active column', () => {
    expect(nextSort(DEFAULT_SORT, 'deviation')).toEqual({ key: 'deviation', dir: 'asc' })
  })

  it('starts text columns ascending and number columns descending', () => {
    expect(nextSort(DEFAULT_SORT, 'coin')).toEqual({ key: 'coin', dir: 'asc' })
    expect(nextSort(DEFAULT_SORT, 'trades')).toEqual({ key: 'trades', dir: 'desc' })
  })
})

describe('rowStatus', () => {
  it('is on peg within 50 bps, using the displayed whole bps', () => {
    expect(rowStatus(row({ venue_id: 'a', deviation_bps: -43.19 }))).toEqual({ kind: 'on-peg' })
    expect(rowStatus(row({ venue_id: 'a', deviation_bps: 50.4 }))).toEqual({ kind: 'on-peg' })
  })

  it('is off peg in either direction', () => {
    expect(rowStatus(row({ venue_id: 'a', deviation_bps: -1084.22 }))).toEqual({
      kind: 'off-peg',
      direction: 'below',
    })
    expect(rowStatus(row({ venue_id: 'a', deviation_bps: 449.32 }))).toEqual({
      kind: 'off-peg',
      direction: 'above',
    })
  })

  it('flags a venue without a Reflector price', () => {
    expect(rowStatus(row({ venue_id: 'a', fair: null, deviation_bps: null }))).toEqual({
      kind: 'no-fair',
    })
  })

  it('flags a venue without a pool price', () => {
    expect(rowStatus(row({ venue_id: 'a', spot: null, deviation_bps: null }))).toEqual({
      kind: 'no-spot',
    })
  })

  it('flags an oracle price older than two Reflector rounds', () => {
    expect(rowStatus(row({ venue_id: 'a', oracle_age_s: 601 }))).toEqual({
      kind: 'oracle-stale',
      ageS: 601,
    })
    expect(rowStatus(row({ venue_id: 'a', oracle_age_s: 600 })).kind).toBe('off-peg')
  })

  it('flags Reflector sources that disagree beyond 75 bps', () => {
    expect(rowStatus(row({ venue_id: 'a', source_gap_bps: -80 }))).toEqual({
      kind: 'source-gap',
      gapBps: -80,
    })
    expect(rowStatus(row({ venue_id: 'a', source_gap_bps: -20.69 })).kind).toBe('off-peg')
  })
})

describe('isSnapshotStale', () => {
  const now = Date.parse('2026-12-19T18:10:00Z')

  it('is stale after five minutes', () => {
    expect(isSnapshotStale('2026-12-19T18:04:59Z', now)).toBe(true)
    expect(isSnapshotStale('2026-12-19T18:05:00Z', now)).toBe(false)
  })
})

describe('venueName', () => {
  it('names the protocol and pool type', () => {
    expect(venueName('aquarius-cp')).toBe('Aquarius')
    expect(venueName('aquarius-stable')).toBe('Aquarius stable')
    expect(venueName('aquarius-concentrated')).toBe('Aquarius concentrated')
    expect(venueName('soroswap')).toBe('Soroswap')
  })
})

describe('highlights', () => {
  it('leads with the furthest off-peg USDC pool and the deepest USDC pool on peg', () => {
    const rows = [
      row({ venue_id: 'mykobo', quote: 'sUSD', deviation_bps: -5462.08 }),
      row({ venue_id: 'ngnc-xlm', quote: 'XLM', deviation_bps: -1174.41 }),
      row({ venue_id: 'ngnc', deviation_bps: -1084.22 }),
      row({ venue_id: 'gbpc', deviation_bps: 449.32 }),
      row({ venue_id: 'eurc-small', deviation_bps: -30, tvl_usd: 896.93 }),
      row({ venue_id: 'eurc-deep', deviation_bps: -43.19, tvl_usd: 541471.5 }),
      row({ venue_id: 'eurc-stable', venue_kind: 'aquarius-stable', deviation_bps: 1 }),
    ]
    const picked = highlights(rows)
    expect(picked.worst?.venue_id).toBe('ngnc')
    expect(picked.healthy?.venue_id).toBe('eurc-deep')
  })

  it('returns nothing to highlight when no pool qualifies', () => {
    expect(highlights([row({ venue_id: 'x', quote: 'XLM' })])).toEqual({
      worst: null,
      healthy: null,
    })
  })
})
