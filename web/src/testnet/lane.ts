import type { LinePoint } from '@/lib/chart'
import type { LaneVenue } from './config'

// Keel and Reflector prices carry 14 decimals; both lane tokens carry 7.
export const PRICE_SCALE = 10n ** 14n
export const TOKEN_DECIMALS = 7
const BPS = 10_000n
const DAY_S = 86_400

export type VenueKind = 'aquarius' | 'soroswap'

export const venueLabel = (kind: VenueKind): string =>
  kind === 'aquarius' ? 'Aquarius' : 'Soroswap'
export type Side = 'buy' | 'sell'

export interface VenueStatus {
  kind: VenueKind
  address: string
  fair: bigint
  spot: bigint
  deviationBps: number
  bandBps: number
}

export interface MandateView {
  treasury: string
  coin: string
  quote: string
  fxSymbol: string
  quoteSymbol: string
  crossSymbol: string | null
  maxAgeS: number
  maxSourceGapBps: number
  quoteDepegBps: number | null
  bandBps: number
  weekendBandBps: number
  maxTradeQuote: bigint
  dailyCapQuote: bigint
  keeperShareBps: number
  keeperCapQuote: bigint
  venues: readonly { kind: VenueKind; address: string }[]
}

export interface MandateState {
  paused: boolean
  day: number
  spentQuote: bigint
}

export interface Rebalance {
  kind: 'rebalance'
  ledger: number
  time: number
  txHash: string
  mandateId: number
  venueIdx: number
  side: Side
  amountIn: bigint
  amountOut: bigint
  fair: bigint
  s0Bps: number
  s1Bps: number
  edge: bigint
  bounty: bigint
  keeper: string
}

export interface ReserveUpdate {
  kind: 'reserves'
  ledger: number
  time: number
  address: string
  /** In the pool's own token order. */
  reserves: readonly [bigint, bigint]
}

export type LaneEvent = Rebalance | ReserveUpdate

/** A contract event with its topics and value already turned into plain values. */
export interface RawEvent {
  ledger: number
  closedAt: string
  txHash: string
  contractId: string
  topic: readonly unknown[]
  value: unknown
}

const record = (value: unknown, what: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${what} is not a struct`)
  }
  return value as Record<string, unknown>
}

const big = (value: unknown, what: string): bigint => {
  if (typeof value === 'bigint') return value
  if (typeof value === 'number' && Number.isInteger(value)) return BigInt(value)
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value)
  throw new TypeError(`${what} is not an integer`)
}

const num = (value: unknown, what: string): number => Number(big(value, what))

const text = (value: unknown, what: string): string => {
  if (typeof value !== 'string') throw new TypeError(`${what} is not text`)
  return value
}

function venueRef(value: unknown): { kind: VenueKind; address: string } {
  if (!Array.isArray(value) || value.length !== 2) throw new TypeError('venue is not an enum')
  const [tag, address] = value as [unknown, unknown]
  if (tag === 'Soroswap') return { kind: 'soroswap', address: text(address, 'venue') }
  if (tag === 'AquariusCp') return { kind: 'aquarius', address: text(address, 'venue') }
  throw new TypeError(`unknown venue ${String(tag)}`)
}

export function decodeStatus(native: unknown): VenueStatus[] {
  if (!Array.isArray(native)) throw new TypeError('status is not a list')
  return native.map((entry: unknown) => {
    const s = record(entry, 'venue status')
    return {
      ...venueRef(s['venue']),
      fair: big(s['fair'], 'fair'),
      spot: big(s['spot'], 'spot'),
      deviationBps: num(s['deviation_bps'], 'deviation_bps'),
      bandBps: num(s['band_bps'], 'band_bps'),
    }
  })
}

const feedSymbol = (value: unknown, what: string): string =>
  text(record(value, what)['symbol'], `${what} symbol`)

function crossSymbol(value: unknown): string | null {
  if (!Array.isArray(value) || value[0] === 'Off') return null
  return feedSymbol(value[1], 'cross_feed')
}

export function decodeMandate(native: unknown): MandateView {
  const m = record(native, 'mandate')
  const depeg = m['quote_depeg_bps']
  const venues = m['venues']
  if (!Array.isArray(venues)) throw new TypeError('venues is not a list')
  return {
    treasury: text(m['treasury'], 'treasury'),
    coin: text(m['coin'], 'coin'),
    quote: text(m['quote'], 'quote'),
    fxSymbol: feedSymbol(m['fx_feed'], 'fx_feed'),
    quoteSymbol: feedSymbol(m['quote_feed'], 'quote_feed'),
    crossSymbol: crossSymbol(m['cross_feed']),
    maxAgeS: num(m['max_age_s'], 'max_age_s'),
    maxSourceGapBps: num(m['max_source_gap_bps'], 'max_source_gap_bps'),
    quoteDepegBps: depeg === null || depeg === undefined ? null : num(depeg, 'quote_depeg_bps'),
    bandBps: num(m['band_bps'], 'band_bps'),
    weekendBandBps: num(m['weekend_band_bps'], 'weekend_band_bps'),
    maxTradeQuote: big(m['max_trade_quote'], 'max_trade_quote'),
    dailyCapQuote: big(m['daily_cap_quote'], 'daily_cap_quote'),
    keeperShareBps: num(m['keeper_share_bps'], 'keeper_share_bps'),
    keeperCapQuote: big(m['keeper_cap_quote'], 'keeper_cap_quote'),
    venues: venues.map(venueRef),
  }
}

export function decodeState(native: unknown): MandateState {
  const s = record(native, 'state')
  if (typeof s['paused'] !== 'boolean') throw new TypeError('paused is not a bool')
  return {
    paused: s['paused'],
    day: num(s['day'], 'day'),
    spentQuote: big(s['spent_quote'], 'spent_quote'),
  }
}

const toSeconds = (iso: string): number => Math.floor(Date.parse(iso) / 1000)

/** Keel receipts and pool reserve updates; any other event returns null. */
export function decodeEvent(raw: RawEvent): LaneEvent | null {
  const [name, second] = raw.topic
  const base = { ledger: raw.ledger, time: toSeconds(raw.closedAt) }
  if (name === 'rebalanced') {
    const v = record(raw.value, 'rebalanced')
    return {
      kind: 'rebalance',
      ...base,
      txHash: raw.txHash,
      mandateId: num(second, 'mandate id'),
      venueIdx: num(v['venue'], 'venue'),
      side: num(v['side'], 'side') === 0 ? 'buy' : 'sell',
      amountIn: big(v['amount_in'], 'amount_in'),
      amountOut: big(v['amount_out'], 'amount_out'),
      fair: big(v['fair'], 'fair'),
      s0Bps: num(v['s0_bps'], 's0_bps'),
      s1Bps: num(v['s1_bps'], 's1_bps'),
      edge: big(v['edge'], 'edge'),
      bounty: big(v['bounty'], 'bounty'),
      keeper: text(v['keeper'], 'keeper'),
    }
  }
  if (name === 'update_reserves' && Array.isArray(raw.value) && raw.value.length === 2) {
    const [a, b] = raw.value as [unknown, unknown]
    return {
      kind: 'reserves',
      ...base,
      address: raw.contractId,
      reserves: [big(a, 'reserve'), big(b, 'reserve')],
    }
  }
  if (name === 'SoroswapPair' && second === 'sync') {
    const v = record(raw.value, 'sync')
    return {
      kind: 'reserves',
      ...base,
      address: raw.contractId,
      reserves: [big(v['new_reserve_0'], 'reserve_0'), big(v['new_reserve_1'], 'reserve_1')],
    }
  }
  return null
}

/** Signed distance of `quote / coin` from `fair` in bps, as the contract computes it. */
export function deviationBps(quote: bigint, coin: bigint, fair: bigint): number {
  const atFair = fair * coin
  if (atFair === 0n) return 0
  return Number(((quote * PRICE_SCALE - atFair) * BPS) / atFair)
}

/** The real rate in force at `time`: the latest known one, or the earliest before any is known. */
function fairAt(fairs: readonly { time: number; fair: bigint }[], time: number): bigint | null {
  const before = fairs.filter((f) => f.time <= time).at(-1)
  return (before ?? fairs[0])?.fair ?? null
}

export interface HistoryInput {
  venues: readonly LaneVenue[]
  coin: string
  events: readonly LaneEvent[]
  statuses: readonly VenueStatus[]
  now: number
}

/**
 * Distance from the real rate per venue over time, from each reserve update. The real rate at
 * each point is the one Keel read at the nearest receipt or status read, since Reflector keeps
 * only a short history of its own.
 */
export function laneHistory({
  venues,
  coin,
  events,
  statuses,
  now,
}: HistoryInput): Map<string, LinePoint[]> {
  const fairs = [
    ...events.flatMap((e) => (e.kind === 'rebalance' ? [{ time: e.time, fair: e.fair }] : [])),
    ...statuses.slice(0, 1).map((s) => ({ time: now, fair: s.fair })),
  ].sort((a, b) => a.time - b.time)
  return new Map(
    venues.map((venue) => {
      const coinFirst = venue.tokenOrder?.[0] === coin
      const updates = events.flatMap((e) =>
        e.kind === 'reserves' && e.address === venue.address && venue.tokenOrder ? [e] : [],
      )
      const points = updates.flatMap((u) => {
        const fair = fairAt(fairs, u.time)
        if (fair === null) return []
        const [first, second] = u.reserves
        const [reserveCoin, reserveQuote] = coinFirst ? [first, second] : [second, first]
        return [{ time: u.time, value: deviationBps(reserveQuote, reserveCoin, fair) }]
      })
      const current = statuses.find((s) => s.address === venue.address)
      const line = current ? [...points, { time: now, value: current.deviationBps }] : points
      return [venue.address, line]
    }),
  )
}

/** The amounts one rebalance settled, enough to value it at the real rate. */
export type Settlement = Pick<
  Rebalance,
  'side' | 'amountIn' | 'amountOut' | 'fair' | 'edge' | 'bounty'
>

/** The keeper bounty in quote units: a buy pays it in the coin it received. */
export const bountyInQuote = (r: Settlement): bigint =>
  r.side === 'buy' ? (r.bounty * r.fair) / PRICE_SCALE : r.bounty

/** What the treasury kept, in quote units, valued at the real rate. */
export const issuerGain = (r: Settlement): bigint => r.edge - bountyInQuote(r)

/** Spend left today under the daily cap; a new UTC day starts from the full cap. */
export function dailyLeft(mandate: MandateView, state: MandateState, nowSeconds: number): bigint {
  const today = Math.floor(nowSeconds / DAY_S)
  const spent = state.day === today ? state.spentQuote : 0n
  const left = mandate.dailyCapQuote - spent
  return left > 0n ? left : 0n
}

export interface Totals {
  issuerGain: bigint
  keeperRewards: bigint
}

export function totals(rebalances: readonly Rebalance[]): Totals {
  return rebalances.reduce<Totals>(
    (sum, r) => ({
      issuerGain: sum.issuerGain + issuerGain(r),
      keeperRewards: sum.keeperRewards + bountyInQuote(r),
    }),
    { issuerGain: 0n, keeperRewards: 0n },
  )
}

// Keel contract errors that stop every keeper; anything else is a read problem.
const ORACLE_ERRORS: Readonly<Record<number, string>> = {
  1207: 'price-unavailable',
  1208: 'stale-oracle',
  1209: 'quote-depeg',
  1210: 'source-gap',
}

export type HaltReason = 'price-unavailable' | 'stale-oracle' | 'quote-depeg' | 'source-gap'

export function haltReason(code: number | undefined): HaltReason | null {
  return code === undefined ? null : ((ORACLE_ERRORS[code] as HaltReason | undefined) ?? null)
}

const WEEK_S = 7 * DAY_S
// The Unix epoch fell on a Thursday, so Friday 21:00 UTC is one day and 21 hours into a week.
const WEEKEND_START_S = DAY_S + 21 * 3_600
const WEEKEND_LEN_S = 2 * DAY_S + 2 * 3_600

/** Friday 21:00 UTC up to Sunday 23:00 UTC, the same window the contract uses. */
export const isWeekend = (seconds: number): boolean =>
  ((seconds % WEEK_S) + WEEK_S - WEEKEND_START_S) % WEEK_S < WEEKEND_LEN_S

export const bandAt = (mandate: MandateView, seconds: number): number =>
  isWeekend(seconds) ? mandate.weekendBandBps : mandate.bandBps

export type PoolState = 'on-peg' | 'off-peg' | 'paused'

/** Whether keepers may act on a venue right now. */
export function poolState(status: VenueStatus, paused: boolean): PoolState {
  if (Math.abs(status.deviationBps) <= status.bandBps) return 'on-peg'
  return paused ? 'paused' : 'off-peg'
}
