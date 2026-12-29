// Test and development fixture only. It is never bundled into production builds.
// Shaped like GET /replay and GET /replay/:venue from the desk API; the totals follow a
// mainnet replay of 2026-12-12 to 2026-12-19 and the paths are generated from a fixed seed.
import type { ReplayRow, ReplaySummary, VenueReplay } from '@/api/types'
import { mulberry32, seedOf } from './series'

const WINDOW_START = Date.parse('2026-12-12T17:45:41Z')
const WINDOW_HOURS = 172.9178
const STEP_MS = 15 * 60_000

type Totals = Omit<ReplayRow, 'window_hours'>

const ROWS: readonly Totals[] = [
  {
    venue: 'aqua-ngnc-usdc',
    label: 'Aquarius NGNC/USDC',
    coin: 'NGNC',
    quote: 'USDC',
    fee_bps: 10,
    exogenous_trades: 62,
    observed_hours_outside_band: 172.9164,
    kept_hours_outside_band: 9.5431,
    observed_worst_bps: -1262,
    kept_worst_bps: 69.31,
    interventions: 29,
    notional_usd: 2.495437,
    edge_usd: 0.067471,
    bounty_usd: 0.006747,
    treasury_net_usd: 0.060724,
    market_vwap_deviation_bps: -725.78,
  },
  {
    venue: 'soroswap-ngnc-usdc',
    label: 'Soroswap NGNC/USDC',
    coin: 'NGNC',
    quote: 'USDC',
    fee_bps: 30,
    exogenous_trades: 11,
    observed_hours_outside_band: 172.9178,
    kept_hours_outside_band: 23.7164,
    observed_worst_bps: -1139.12,
    kept_worst_bps: 94.73,
    interventions: 11,
    notional_usd: 0.957842,
    edge_usd: 0.032038,
    bounty_usd: 0.006409,
    treasury_net_usd: 0.025629,
    market_vwap_deviation_bps: -725.78,
  },
  {
    venue: 'aqua-mykobo-eurc-susd',
    label: 'Aquarius Mykobo EURC/sUSD',
    coin: 'EURC',
    quote: 'sUSD',
    fee_bps: 30,
    exogenous_trades: 183,
    observed_hours_outside_band: 172.9219,
    kept_hours_outside_band: 13.5331,
    observed_worst_bps: -5510.34,
    kept_worst_bps: -78.23,
    interventions: 8,
    notional_usd: 1534.714272,
    edge_usd: 667.746114,
    bounty_usd: 14.546143,
    treasury_net_usd: 653.199971,
    market_vwap_deviation_bps: -5492.98,
  },
  {
    venue: 'soroswap-usdc-eurc',
    label: 'Soroswap USDC/EURC',
    coin: 'EURC',
    quote: 'USDC',
    fee_bps: 30,
    exogenous_trades: 144,
    observed_hours_outside_band: 2.7433,
    kept_hours_outside_band: 2.7433,
    observed_worst_bps: -66.21,
    kept_worst_bps: -66.21,
    interventions: 0,
    notional_usd: 0,
    edge_usd: 0,
    bounty_usd: 0,
    treasury_net_usd: 0,
    market_vwap_deviation_bps: -23.57,
  },
]

const iso = (ms: number): string => new Date(ms).toISOString().replace('.000Z', 'Z')
const round2 = (value: number): number => Math.round(value * 100) / 100

export function replaySummaryFixture(): ReplaySummary {
  return {
    generated_at: '2026-12-19T22:41:00Z',
    window: { start: iso(WINDOW_START), end: iso(WINDOW_START + WINDOW_HOURS * 3_600_000) },
    venues: ROWS.map((row) => ({ ...row, window_hours: WINDOW_HOURS })),
    excluded: [
      {
        venue: 'aqua-aqua-ngnc',
        reason: 'no Reflector price for one of the tokens, so no fair price',
      },
      {
        venue: 'aqua-usdc-eurc-conc',
        reason: 'not a constant-product pool; keel trades constant-product venues only',
      },
    ],
    susd_check: { reserve_price_usdc: { median: 0.991574 } },
  }
}

export function venueReplayFixture(venueId: string): VenueReplay | null {
  const row = ROWS.find((r) => r.venue === venueId)
  if (!row) return null
  const random = mulberry32(seedOf(venueId))
  const steps = Math.floor((WINDOW_HOURS * 3_600_000) / STEP_MS)
  const acts = new Set(
    Array.from({ length: row.interventions }, (_, i) =>
      Math.floor(((i + 0.5) * steps) / row.interventions),
    ),
  )
  const series = Array.from({ length: steps + 1 }, (_, i) => {
    const observed = row.observed_worst_bps * (0.7 + random() * 0.3)
    const kept = acts.has(i) ? row.observed_worst_bps * 0.2 : (random() - 0.5) * 60
    return {
      t: iso(WINDOW_START + i * STEP_MS),
      observed_bps: round2(observed),
      kept_bps: round2(kept),
      band_bps: 50,
    }
  })
  const share = row.interventions === 0 ? 0 : 1 / row.interventions
  const interventions = [...acts].map((i) => ({
    t: iso(WINDOW_START + i * STEP_MS),
    ledger: 65961252 + i * 180,
    side: row.observed_worst_bps < 0 ? ('buy' as const) : ('sell' as const),
    amount_in: round2(row.notional_usd * share),
    amount_out: round2(row.notional_usd * share * 1400),
    notional_usd: row.notional_usd * share,
    s0_bps: round2(row.observed_worst_bps * 0.2),
    s1_bps: -10,
    edge_usd: row.edge_usd * share,
    bounty_usd: row.bounty_usd * share,
  }))
  return {
    venue: row.venue,
    label: row.label,
    kind: row.venue.startsWith('soroswap') ? 'soroswap' : 'aquarius-cp',
    pool: 'CBTGLCDJ2DFOZF7C73ITBACMNX2MFCT3ETJALUSYFACKQBTKIOLXXUQK',
    coin: row.coin,
    quote: row.quote,
    fee_bps: row.fee_bps,
    window: { start: series[0]?.t ?? '', end: series.at(-1)?.t ?? '', hours: WINDOW_HOURS },
    mandate: { band_bps: 50, weekend_band_bps: 100, keeper_share_bps: 1000 },
    observed: {
      hours_outside_band: row.observed_hours_outside_band,
      worst_deviation_bps: row.observed_worst_bps,
      mean_abs_deviation_bps: Math.abs(row.observed_worst_bps) * 0.75,
    },
    kept: {
      hours_outside_band: row.kept_hours_outside_band,
      worst_deviation_bps: row.kept_worst_bps,
      mean_abs_deviation_bps: 27,
    },
    keel: {
      interventions: row.interventions,
      notional_usd: row.notional_usd,
      edge_usd: row.edge_usd,
      bounty_usd: row.bounty_usd,
      treasury_net_usd: row.treasury_net_usd,
    },
    exogenous: { trades: row.exogenous_trades, notional_usd: 3.49 },
    series,
    interventions,
  }
}
