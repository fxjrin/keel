import * as z from 'zod/mini'

const price = z.nullable(z.number())
const fixedPoint = z.nullable(z.string().check(z.regex(/^\d+$/)))

const sdexSchema = z.object({
  bid: price,
  ask: price,
  mid: price,
  spread_bps: z.nullable(z.number()),
  deviation_bps: z.nullable(z.number()),
})

export const deskRowSchema = z.object({
  venue_id: z.string(),
  venue: z.string(),
  venue_kind: z.string(),
  pool: z.string(),
  coin: z.string(),
  coin_issuer: z.nullable(z.string()),
  coin_domain: z.nullable(z.string()),
  quote: z.string(),
  fee_bps: z.number(),
  fair: price,
  spot: price,
  deviation_bps: z.nullable(z.number()),
  fair_e14: fixedPoint,
  spot_e14: fixedPoint,
  reserves: z.nullable(z.object({ coin: z.number(), quote: z.number() })),
  tvl_usd: z.nullable(z.number()),
  dollars_to_fair: z.nullable(z.number()),
  side_to_fair: z.nullable(z.enum(['buy', 'sell', 'none'])),
  source_gap_bps: z.nullable(z.number()),
  oracle_age_s: z.nullable(z.number()),
  weekend: z.boolean(),
  sdex: z.nullable(sdexSchema),
  trades_7d: z.number(),
  last_trade_at: z.nullable(z.string()),
  last_ledger: z.number(),
  updated_at: z.string(),
  notes: z.array(z.string()),
})

export const deskSnapshotSchema = z.object({
  updated_at: z.string(),
  ledger: z.number(),
  rows: z.array(deskRowSchema),
})

const seriesPointSchema = z.object({
  t: z.string(),
  ledger: z.number(),
  spot: z.number(),
  fair: z.number(),
  deviation_bps: z.number(),
})

const tradePointSchema = z.object({
  t: z.string(),
  ledger: z.number(),
  tx: z.string(),
  side: z.enum(['buy', 'sell']),
  coin_amount: z.number(),
  quote_amount: z.number(),
  price: z.number(),
  price_deviation_bps: z.nullable(z.number()),
  spot_after: z.nullable(z.number()),
  deviation_bps_after: z.nullable(z.number()),
  notional_usd: z.nullable(z.number()),
})

export const venueSeriesSchema = z.object({
  venue: z.string(),
  label: z.string(),
  coin: z.string(),
  quote: z.string(),
  line: z.array(seriesPointSchema),
  trades: z.array(tradePointSchema),
})

export type DeskRow = z.infer<typeof deskRowSchema>
export type DeskSnapshot = z.infer<typeof deskSnapshotSchema>
export type SeriesPoint = z.infer<typeof seriesPointSchema>
export type TradePoint = z.infer<typeof tradePointSchema>
export type VenueSeries = z.infer<typeof venueSeriesSchema>

const replayRowSchema = z.object({
  venue: z.string(),
  label: z.string(),
  coin: z.string(),
  quote: z.string(),
  fee_bps: z.number(),
  window_hours: z.number(),
  exogenous_trades: z.number(),
  observed_hours_outside_band: z.number(),
  kept_hours_outside_band: z.number(),
  observed_worst_bps: z.number(),
  kept_worst_bps: z.number(),
  interventions: z.number(),
  notional_usd: z.number(),
  edge_usd: z.number(),
  bounty_usd: z.number(),
  treasury_net_usd: z.number(),
  market_vwap_deviation_bps: z.nullable(z.number()),
})

export const replaySummarySchema = z.object({
  generated_at: z.string(),
  window: z.object({ start: z.string(), end: z.string() }),
  venues: z.array(replayRowSchema),
  excluded: z.array(z.object({ venue: z.string(), reason: z.string() })),
  susd_check: z.optional(
    z.nullable(z.object({ reserve_price_usdc: z.object({ median: z.number() }) })),
  ),
})

const pathStatsSchema = z.object({
  hours_outside_band: z.number(),
  worst_deviation_bps: z.number(),
  mean_abs_deviation_bps: z.number(),
})

const replayPointSchema = z.object({
  t: z.string(),
  observed_bps: z.number(),
  kept_bps: z.number(),
  band_bps: z.number(),
})

const replayInterventionSchema = z.object({
  t: z.string(),
  ledger: z.nullable(z.number()),
  side: z.enum(['buy', 'sell']),
  amount_in: z.number(),
  amount_out: z.number(),
  notional_usd: z.number(),
  s0_bps: z.number(),
  s1_bps: z.number(),
  edge_usd: z.number(),
  bounty_usd: z.number(),
})

export const venueReplaySchema = z.object({
  venue: z.string(),
  label: z.string(),
  kind: z.string(),
  pool: z.string(),
  coin: z.string(),
  quote: z.string(),
  fee_bps: z.number(),
  window: z.object({ start: z.string(), end: z.string(), hours: z.number() }),
  mandate: z.object({
    band_bps: z.number(),
    weekend_band_bps: z.number(),
    keeper_share_bps: z.number(),
  }),
  observed: pathStatsSchema,
  kept: pathStatsSchema,
  keel: z.object({
    interventions: z.number(),
    notional_usd: z.number(),
    edge_usd: z.number(),
    bounty_usd: z.number(),
    treasury_net_usd: z.number(),
  }),
  exogenous: z.object({ trades: z.number(), notional_usd: z.number() }),
  series: z.array(replayPointSchema),
  interventions: z.array(replayInterventionSchema),
})

export type ReplayRow = z.infer<typeof replayRowSchema>
export type ReplaySummary = z.infer<typeof replaySummarySchema>
export type ReplayPoint = z.infer<typeof replayPointSchema>
export type ReplayIntervention = z.infer<typeof replayInterventionSchema>
export type VenueReplay = z.infer<typeof venueReplaySchema>
