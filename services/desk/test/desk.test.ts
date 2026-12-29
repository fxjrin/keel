import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { type DeskRow, type LivePrices, type VenueReading, buildRow } from '../src/desk.js'
import { geometricMid } from '../src/math.js'
import type { Sampler, Series, Snapshot } from '../src/sampler.js'
import { samplePoint, toSample } from '../src/samples.js'
import { VENUES } from '../src/venues.js'

const at = new Date('2026-12-19T17:50:39Z') // a Saturday
const ts = 1_797_702_300

const prices: LivePrices = {
  fx: {
    NGN: { price: 72_585_253_157n, timestamp: ts },
    EUR: { price: 106_972_202_936_436n, timestamp: ts },
    GBP: { price: 127_859_770_100_414n, timestamp: ts },
  },
  cex: {
    USDC: { price: 100_038_875_474_580n, timestamp: ts - 300 },
    EURC: { price: 106_755_286_687_155n, timestamp: ts - 300 },
    XLM: { price: 11_845_927_053_231n, timestamp: ts - 300 },
  },
}

const venue = (id: string) => VENUES.find((v) => v.id === id)!

const reading = (overrides: Partial<VenueReading>): VenueReading => ({
  ledger: 66_082_253,
  at,
  feeBps: 10,
  protocolShareBps: 5_000,
  reserves: null,
  quotedMid: null,
  sdex: null,
  ...overrides,
})

const stats = { trades7d: 62, lastTradeAt: '2026-12-19T10:16:59Z' }

describe('buildRow', () => {
  it('reports the NGNC Aquarius gap, the size that closes it and the weekend flag', () => {
    const row = buildRow(
      venue('aqua-ngnc-usdc'),
      reading({ reserves: { coin: 111_260_106_577n, quote: 71_975_928n } }),
      prices,
      stats,
    )
    expect(row).toMatchObject({
      coin: 'NGNC',
      quote: 'USDC',
      fair_e14: '72557046260',
      spot_e14: '64691586422',
      deviation_bps: -1084.04,
      side_to_fair: 'buy',
      trades_7d: 62,
      last_ledger: 66_082_253,
      weekend: true,
      oracle_age_s: 639, // the older of the two rounds
    })
    expect(row.dollars_to_fair).toBeCloseTo(0.43, 2)
    expect(row.reserves).toEqual({ coin: 11_126.0106577, quote: 7.1975928 })
  })

  it('reports the gap between Reflector FX EUR and CEX EURC for Circle EURC', () => {
    const row = buildRow(
      venue('soroswap-usdc-eurc'),
      reading({
        feeBps: 30,
        protocolShareBps: 0,
        reserves: { coin: 2_536_359_703_927n, quote: 2_700_521_816_318n },
      }),
      prices,
      stats,
    )
    expect(row.source_gap_bps).toBe(-20.28)
    expect(row.deviation_bps).toBeLessThan(0)
    expect(row.dollars_to_fair).toBeGreaterThan(100)
  })

  it('uses the quoted mid for pools that are not constant product, with no size to fair', () => {
    const mid = geometricMid(106_100_000_000_000n, 106_900_000_000_000n)
    const row = buildRow(venue('aqua-usdc-eurc-conc'), reading({ quotedMid: mid }), prices, stats)
    expect(row.spot).toBeCloseTo(1.065, 3)
    expect(row.dollars_to_fair).toBeNull()
    expect(row.side_to_fair).toBeNull()
    expect(row.notes).toContain('not constant product: spot is a two-sided quote mid')
  })

  it('has no fair price when the quote has no Reflector feed', () => {
    const row = buildRow(
      venue('aqua-aqua-ngnc'),
      reading({ reserves: { coin: 45_803_031_003n, quote: 152_070_654_091n } }),
      prices,
      stats,
    )
    expect(row.fair).toBeNull()
    expect(row.deviation_bps).toBeNull()
    expect(row.spot).toBeCloseTo(3.32, 2)
  })

  it('ignores the SDEX mid when the book is wider than 10%', () => {
    const wide = buildRow(
      venue('aqua-ngnc-usdc'),
      reading({ reserves: { coin: 1n, quote: 1n }, sdex: { bid: 0.00053, ask: 0.003 } }),
      prices,
      stats,
    )
    expect(wide.sdex?.deviation_bps).toBeNull()
    expect(wide.sdex?.spread_bps).toBeGreaterThan(1_000)
    const tight = buildRow(
      venue('soroswap-usdc-eurc'),
      reading({ reserves: { coin: 1n, quote: 1n }, sdex: { bid: 1.0632905, ask: 1.06427 } }),
      prices,
      stats,
    )
    expect(tight.sdex?.deviation_bps).toBeCloseTo(-52, 0)
  })
})

describe('geometricMid', () => {
  it('cancels a symmetric fee on both sides of a quote', () => {
    const fair = 106_930_000_000_000n
    const bid = (fair * 9_970n) / 10_000n
    const ask = (fair * 10_000n) / 9_970n
    const mid = geometricMid(bid, ask)
    expect(fair - mid).toBeGreaterThanOrEqual(0n)
    expect(fair - mid).toBeLessThanOrEqual(1n)
  })
})

describe('desk api', () => {
  const row = (id: string, deviation: number | null): DeskRow =>
    ({ venue_id: id, deviation_bps: deviation }) as DeskRow
  const snapshot: Snapshot = {
    updated_at: at.toISOString(),
    ledger: 66_082_253,
    rows: [row('a', -40), row('b', null), row('c', 1_084), row('d', -500)],
  }
  const series: Series = {
    venue: 'a',
    label: 'A',
    coin: 'EURC',
    quote: 'USDC',
    line: [],
    trades: [],
  }
  const sampler = (latest: Snapshot | undefined): Pick<Sampler, 'latest' | 'series'> => ({
    latest: () => latest,
    series: (id) => (id === 'a' ? series : undefined),
  })
  const app = createApp({ sampler: sampler(snapshot), allowedOrigins: ['http://localhost:5173'] })

  it('sorts desk rows by absolute deviation, rows without a price last', async () => {
    const response = await app.request('/desk')
    const body = (await response.json()) as Snapshot
    expect(body.rows.map((r) => r.venue_id)).toEqual(['c', 'd', 'a', 'b'])
  })

  it('answers 503 before the first sample', async () => {
    const empty = createApp({ sampler: sampler(undefined), allowedOrigins: [] })
    expect((await empty.request('/desk')).status).toBe(503)
  })

  it('serves a venue series and 404 for an unknown venue', async () => {
    expect(await (await app.request('/series/a')).json()).toEqual(series)
    expect((await app.request('/series/zzz')).status).toBe(404)
  })

  it('allows the local web app origin', async () => {
    const response = await app.request('/desk', { headers: { Origin: 'http://localhost:5173' } })
    expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
  })
})

describe('samples', () => {
  it('stores a row compactly and reads it back as the same series point', () => {
    const row = buildRow(
      venue('aqua-ngnc-usdc'),
      reading({ reserves: { coin: 111_260_106_577n, quote: 71_975_928n } }),
      prices,
      stats,
    )
    const sample = toSample(row)
    expect(sample).toMatchObject({
      venue: 'aqua-ngnc-usdc',
      spot: '64691586422',
      fair: '72557046260',
      reserves: [11_126.0106577, 7.1975928],
    })
    expect(samplePoint(JSON.parse(JSON.stringify(sample)) as typeof sample)).toEqual({
      t: row.updated_at,
      ledger: row.last_ledger,
      spot: row.spot,
      fair: row.fair,
      deviation_bps: row.deviation_bps,
    })
  })
})
