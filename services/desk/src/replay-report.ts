import type { CpReserves } from './cp.js'
import { type MandateRules, type Side, type SizeLimit, notionalOf } from './mandate.js'
import { toNumber } from './math.js'
import { usdValue } from './valuation.js'
import type { Venue } from './venues.js'

export const DECIMALS = 7 // the keel contract trades 7-decimal tokens only

export type BlockReason = 'stale_oracle' | 'quote_depeg' | 'source_gap' | 'no_size' | 'daily_cap'

export type Trigger = 'start' | 'trade' | 'liquidity' | 'oracle' | 'band'

export interface Intervention {
  t: string
  ledger: number | null
  trigger: Trigger
  side: Side
  /** Whole units of the asset paid (quote for a buy, coin for a sell) and of the asset received. */
  amount_in: number
  amount_out: number
  notional_quote: number
  notional_usd: number
  /** Average price in quote per coin, fee included. */
  avg_price: number
  fair: number
  band_bps: number
  s0_bps: number
  s1_bps: number
  edge_quote: number
  edge_usd: number
  bounty_quote: number
  bounty_usd: number
  limited_by: SizeLimit
  raw: {
    amount_in: string
    amount_out: string
    fair_lo: string
    fair_hi: string
    edge: string
    bounty_quote: string
    bounty_paid: string
  }
}

export interface ReplayPoint {
  t: string
  observed_bps: number
  kept_bps: number
  band_bps: number
}

export interface PathStats {
  hours_outside_band: number
  share_outside_band: number
  /** Time in which some rebalance would have passed the contract's rules, caps aside. */
  hours_actionable: number
  worst_deviation_bps: number
  mean_abs_deviation_bps: number
  start_deviation_bps: number
  end_deviation_bps: number
}

export interface VenueReplay {
  venue: string
  label: string
  kind: Venue['kind']
  pool: string
  coin: string
  quote: string
  fee_bps: number
  protocol_fee_share_bps: number
  window: { start: string; end: string; hours: number; first_ledger: number; last_ledger: number }
  mandate: {
    band_bps: number
    weekend_band_bps: number
    max_trade_quote: number
    daily_cap_quote: number
    keeper_share_bps: number
    keeper_cap_quote: number
    max_age_s: number
    quote_depeg_bps: number | null
    max_source_gap_bps: number | null
  }
  reconstruction: {
    swaps: number
    liquidity_steps: number
    exact_swaps: number
    start_reserves: [number, number]
    end_reserves_observed: [number, number]
    end_reserves_kept: [number, number]
  }
  observed: PathStats
  kept: PathStats & { worst_before_action_bps: number }
  keel: {
    interventions: number
    buys: number
    sells: number
    notional_quote: number
    notional_usd: number
    edge_quote: number
    edge_usd: number
    bounty_usd: number
    treasury_net_usd: number
    bounties_at_cap: number
    limited_by: Record<SizeLimit, number>
    blocked: Record<BlockReason, number>
    inventory: {
      coin_change: number
      quote_change: number
      peak_coin_spent: number
      peak_quote_spent: number
      mark_to_fair_end_usd: number
    }
  }
  exogenous: { trades: number; notional_usd: number; output_change_usd: number }
  series: ReplayPoint[]
  interventions: Intervention[]
}

/** The treasury's running position from Keel rebalances, in raw units. */
export interface Treasury {
  day: number
  spent: bigint
  coin: bigint
  quote: bigint
  lowestCoin: bigint
  lowestQuote: bigint
}

/** Observed and kept pool state from one moment until the next. */
export interface Snapshot {
  t: number
  bandBps: number
  observed: number
  kept: number
  observedOutside: boolean
  keptOutside: boolean
  observedActionable: boolean
  keptActionable: boolean
}

export const whole = (raw: bigint): number => toNumber(raw, DECIMALS)

export const usd = (raw: bigint, price: bigint): number => usdValue(raw, DECIMALS, price)

export const round = (value: number, digits: number): number => Number(value.toFixed(digits))

// Same shape as ledgerClosedAt, which has no fractional seconds.
export const isoSeconds = (t: number): string =>
  new Date(t * 1000).toISOString().replace('.000Z', 'Z')

export const pair = (r: CpReserves): [number, number] => [whole(r.coin), whole(r.quote)]

export const countBy = <K extends string>(
  keys: readonly K[],
  values: readonly K[],
): Record<K, number> =>
  Object.fromEntries(keys.map((k) => [k, values.filter((v) => v === k).length])) as Record<
    K,
    number
  >

export const BLOCK_REASONS: readonly BlockReason[] = [
  'stale_oracle',
  'quote_depeg',
  'source_gap',
  'no_size',
  'daily_cap',
]

const SIZE_LIMITS: readonly SizeLimit[] = ['fair', 'band_price', 'budget']

interface Picked {
  deviation: number
  outside: boolean
  actionable: boolean
}

/** Time-weighted statistics of one path; each snapshot lasts until the next one or `end`. */
export function pathStats(
  snapshots: readonly Snapshot[],
  end: number,
  pick: (s: Snapshot) => Picked,
): PathStats {
  const first = snapshots[0]!
  const total = end - first.t
  const spans = snapshots.map((s, i) => ({ ...pick(s), dt: (snapshots[i + 1]?.t ?? end) - s.t }))
  const sum = (f: (span: (typeof spans)[number]) => number): number =>
    spans.reduce((acc, span) => acc + f(span), 0)
  const outside = sum((s) => (s.outside ? s.dt : 0))
  const worst = spans.reduce((a, b) => (Math.abs(b.deviation) > Math.abs(a.deviation) ? b : a))
  return {
    hours_outside_band: round(outside / 3600, 4),
    share_outside_band: total > 0 ? round(outside / total, 4) : spans[0]!.outside ? 1 : 0,
    hours_actionable: round(sum((s) => (s.actionable ? s.dt : 0)) / 3600, 4),
    worst_deviation_bps: worst.deviation,
    mean_abs_deviation_bps:
      total > 0
        ? round(sum((s) => Math.abs(s.deviation) * s.dt) / total, 2)
        : Math.abs(spans[0]!.deviation),
    start_deviation_bps: spans[0]!.deviation,
    end_deviation_bps: spans.at(-1)!.deviation,
  }
}

/** The state in force at every bucket boundary, plus the window end. */
export function downsample(
  snapshots: readonly Snapshot[],
  end: number,
  bucket: number,
): ReplayPoint[] {
  const start = snapshots[0]!.t
  const count = Math.floor((end - start) / bucket) + 1
  const times = [...Array.from({ length: count }, (_, k) => start + k * bucket), end].filter(
    (t, i, all) => i === 0 || t > all[i - 1]!,
  )
  let cursor = 0
  return times.map((t) => {
    while (cursor + 1 < snapshots.length && snapshots[cursor + 1]!.t <= t) cursor++
    const s = snapshots[cursor]!
    return { t: isoSeconds(t), observed_bps: s.observed, kept_bps: s.kept, band_bps: s.bandBps }
  })
}

export function keelTotals(
  acts: readonly Intervention[],
  treasury: Treasury,
  blocked: Record<BlockReason, number>,
  rules: MandateRules,
  endUsd: { coin: bigint; quote: bigint },
): VenueReplay['keel'] {
  const raw = (pick: (a: Intervention) => bigint): bigint =>
    acts.reduce((sum, a) => sum + pick(a), 0n)
  const total = (pick: (a: Intervention) => number): number =>
    round(
      acts.reduce((sum, a) => sum + pick(a), 0),
      6,
    )
  const notional = raw((a) =>
    notionalOf(a.side, BigInt(a.raw.amount_in), {
      lo: BigInt(a.raw.fair_lo),
      hi: BigInt(a.raw.fair_hi),
    }),
  )
  const edgeUsd = total((a) => a.edge_usd)
  const bountyUsd = total((a) => a.bounty_usd)
  const { coin, quote, lowestCoin, lowestQuote } = treasury
  return {
    interventions: acts.length,
    buys: acts.filter((a) => a.side === 'buy').length,
    sells: acts.filter((a) => a.side === 'sell').length,
    notional_quote: whole(notional),
    notional_usd: total((a) => a.notional_usd),
    edge_quote: whole(raw((a) => BigInt(a.raw.edge))),
    edge_usd: edgeUsd,
    bounty_usd: bountyUsd,
    treasury_net_usd: round(edgeUsd - bountyUsd, 6),
    bounties_at_cap: acts.filter(
      (a) => rules.keeperCapQuote > 0n && BigInt(a.raw.bounty_quote) === rules.keeperCapQuote,
    ).length,
    limited_by: countBy(
      SIZE_LIMITS,
      acts.map((a) => a.limited_by),
    ),
    blocked,
    inventory: {
      coin_change: whole(coin),
      quote_change: whole(quote),
      peak_coin_spent: whole(-lowestCoin),
      peak_quote_spent: whole(-lowestQuote),
      mark_to_fair_end_usd: round(usd(coin, endUsd.coin) + usd(quote, endUsd.quote), 6),
    },
  }
}

export const mandateView = (rules: MandateRules): VenueReplay['mandate'] => ({
  band_bps: rules.bandBps,
  weekend_band_bps: rules.weekendBandBps,
  max_trade_quote: whole(rules.maxTradeQuote),
  daily_cap_quote: whole(rules.dailyCapQuote),
  keeper_share_bps: rules.keeperShareBps,
  keeper_cap_quote: whole(rules.keeperCapQuote),
  max_age_s: rules.maxAgeS,
  quote_depeg_bps: rules.quoteDepegBps,
  max_source_gap_bps: rules.maxSourceGapBps,
})
