import { type CpModel, type CpReserves, swapExactIn } from './cp.js'
import type { StoredEvent } from './events.js'
import {
  BPS,
  type Band,
  type Fair,
  type MandateRules,
  type Side,
  type SizeLimit,
  activeBandBps,
  bandPrices,
  bountyOf,
  edgeOf,
  fairBounds,
  notionalOf,
  position,
  sizeRebalance,
} from './mandate.js'
import { PRICE_DECIMALS, PRICE_SCALE, deviationBps, spotPrice, toNumber } from './math.js'
import { parseOracleRounds } from './oracle.js'
import type { VenueLayout } from './reads.js'
import {
  BLOCK_REASONS,
  type BlockReason,
  DECIMALS,
  type Intervention,
  type Snapshot,
  type Treasury,
  type Trigger,
  type VenueReplay,
  countBy,
  downsample,
  isoSeconds,
  keelTotals,
  mandateView,
  pair,
  pathStats,
  round,
  usd,
  whole,
} from './replay-report.js'
import { type ReserveStep, cpModel, reservePath } from './reserve-path.js'
import { fixedUsdPrice } from './valuation.js'
import {
  FEED_CONTRACTS,
  type Feed,
  TOKENS,
  type UsdSource,
  type Venue,
  isConstantProduct,
} from './venues.js'

const P = PRICE_SCALE
const DAY_SECONDS = 86_400
const WEEK_SECONDS = 604_800
const FRIDAY_2100_OFFSET = 162_000 // seconds from a Thursday 00:00 UTC epoch week start
const WEEKEND_SECONDS = 172_800
// A rebalance clipped by the per-trade cap leaves room for another one in the next ledger.
const MAX_REBALANCES_PER_CHECK = 25
const DEFAULT_BUCKET_SECONDS = 900
// Larger than any pool, so a size check with it ignores the caps.
const NO_CAP = 2n ** 100n

export interface ReplayInput {
  venue: Venue
  layout: VenueLayout
  events: readonly StoredEvent[]
  /** Reflector update events of both feeds. */
  oracle: readonly StoredEvent[]
  /** Mandate to replay; sized to the venue at the start of the window when omitted. */
  rules?: MandateRules
  /** Last ledger covered by every source; later events are ignored. */
  lastLedger?: number
  /** Reserves in token order before the first event; recovered from the first swap when omitted. */
  start?: readonly bigint[]
  bucketSeconds?: number
}

export const isReplayable = (venue: Venue): boolean =>
  isConstantProduct(venue.kind) &&
  TOKENS[venue.coin].usd !== null &&
  TOKENS[venue.quote].usd !== null

/**
 * The mandate the replay gives a venue: 50 bps band, 100 bps weekend band, 5% of the pool's value
 * at fair per trade and 20% per day, keeper share capped so share * weekend band stays within the
 * pool fee, and the oracle gates of the contract.
 */
export function replayRules(
  venue: Venue,
  model: CpModel,
  start: CpReserves,
  fair: Fair,
): MandateRules {
  const tvlQuote = start.quote + (start.coin * fair.lo) / P
  const maxTradeQuote = (tvlQuote * 500n) / BPS
  const weekendBandBps = 100
  return {
    bandBps: 50,
    weekendBandBps,
    maxTradeQuote,
    dailyCapQuote: maxTradeQuote * 4n,
    keeperShareBps: Math.min(2_000, Math.floor((model.feeBps * Number(BPS)) / weekendBandBps)),
    keeperCapQuote: maxTradeQuote / 100n,
    maxAgeS: 900,
    quoteDepegBps: venue.quote === 'USDC' ? 50 : null,
    maxSourceGapBps: venue.cross ? 75 : null,
  }
}

interface Price {
  price: bigint
  timestamp: number
}

type Prices = ReadonlyMap<string, Price>

const FEED_BY_CONTRACT = new Map(
  (Object.entries(FEED_CONTRACTS) as [Feed, string][]).map(([feed, contract]) => [contract, feed]),
)

function withRound(prices: Prices, event: StoredEvent): Prices {
  const feed = FEED_BY_CONTRACT.get(event.contractId)
  const [round] = parseOracleRounds([event])
  if (!feed || !round) return prices
  const next = new Map(prices)
  for (const [symbol, price] of round.prices) {
    next.set(`${feed}:${symbol}`, { price, timestamp: round.timestamp })
  }
  return next
}

function usdOf(source: UsdSource, prices: Prices): Price | null {
  if (source === null) return null
  // A fixed price has no round, so it never goes stale.
  if ('fixedUsd' in source) {
    return { price: fixedUsdPrice(source.fixedUsd), timestamp: Number.POSITIVE_INFINITY }
  }
  return prices.get(`${source.feed}:${source.symbol}`) ?? null
}

interface OracleView {
  fair: Fair
  coinUsd: bigint
  quoteUsd: bigint
  /** The first oracle gate the contract would fail on, if any. */
  blocked: BlockReason | null
}

const absolute = (value: bigint): bigint => (value < 0n ? -value : value)

/** Fair price from the prices in force; with `rules`, also the oracle gate that would refuse a trade. */
function oracleView(
  venue: Venue,
  rules: MandateRules | null,
  prices: Prices,
  t: number,
): OracleView | null {
  const coin = usdOf(TOKENS[venue.coin].usd, prices)
  const quote = usdOf(TOKENS[venue.quote].usd, prices)
  if (!coin || !quote || coin.price <= 0n || quote.price <= 0n) return null
  const cross = venue.cross
    ? (prices.get(`${venue.cross.feed}:${venue.cross.symbol}`) ?? null)
    : null
  const view: OracleView = {
    fair: fairBounds(coin.price, quote.price),
    coinUsd: coin.price,
    quoteUsd: quote.price,
    blocked: null,
  }
  if (!rules) return view
  const reads = cross ? [coin, quote, cross] : [coin, quote]
  const stale = reads.some((p) => t - p.timestamp > rules.maxAgeS)
  const depeg =
    rules.quoteDepegBps !== null &&
    absolute(quote.price - P) * BPS > BigInt(rules.quoteDepegBps) * P
  const gap =
    rules.maxSourceGapBps !== null &&
    (!cross ||
      absolute(coin.price - cross.price) * BPS > BigInt(rules.maxSourceGapBps) * coin.price)
  const blocked: BlockReason | null = stale
    ? 'stale_oracle'
    : depeg
      ? 'quote_depeg'
      : gap
        ? 'source_gap'
        : null
  return { ...view, blocked }
}

interface Moment {
  t: number
  time: string
  ledger: number | null
  steps: ReserveStep[]
  rounds: StoredEvent[]
}

const seconds = (iso: string): number => Math.floor(Date.parse(iso) / 1000)

/** Friday 21:00 and Sunday 21:00 UTC instants in (from, to], when the active band changes. */
function bandChanges(from: number, to: number): number[] {
  const weekStart = from - ((from + WEEK_SECONDS - FRIDAY_2100_OFFSET) % WEEK_SECONDS)
  const weeks = Math.ceil((to - weekStart) / WEEK_SECONDS) + 1
  return Array.from({ length: weeks }, (_, k) => weekStart + k * WEEK_SECONDS)
    .flatMap((friday) => [friday, friday + WEEKEND_SECONDS])
    .filter((t) => t > from && t <= to)
}

/** Ledgers with venue or oracle events, plus band changes, in time order. */
function buildMoments(steps: readonly ReserveStep[], oracle: readonly StoredEvent[]): Moment[] {
  const byLedger = new Map<number, Moment>()
  const momentOf = (ledger: number, time: string): Moment => {
    const found = byLedger.get(ledger)
    if (found) return found
    const created: Moment = { t: seconds(time), time, ledger, steps: [], rounds: [] }
    byLedger.set(ledger, created)
    return created
  }
  for (const step of steps) momentOf(step.ledger, step.time).steps.push(step)
  for (const event of oracle) momentOf(event.ledger, event.ledgerClosedAt).rounds.push(event)
  const ledgers = [...byLedger.values()].sort((a, b) => (a.ledger ?? 0) - (b.ledger ?? 0))
  if (ledgers.length === 0) return []
  const changes = bandChanges(ledgers[0]!.t, ledgers.at(-1)!.t).map((t): Moment => ({
    t,
    time: isoSeconds(t),
    ledger: null,
    steps: [],
    rounds: [],
  }))
  return [...ledgers, ...changes].sort((a, b) => a.t - b.t || (a.ledger === null ? 1 : -1))
}

interface ActContext {
  model: CpModel
  rules: MandateRules
  view: OracleView
  t: number
  moment: Moment
  trigger: Trigger
}

interface ActResult {
  kept: CpReserves
  treasury: Treasury
  interventions: Intervention[]
  blocked: BlockReason | null
}

const deviationOf = (r: CpReserves, fair: Fair): number =>
  deviationBps(spotPrice(r.coin, r.quote, DECIMALS, DECIMALS), fair.lo)

interface Fill {
  side: Side
  amountIn: bigint
  amountOut: bigint
  before: CpReserves
  after: CpReserves
  limitedBy: SizeLimit
}

/** The Rebalanced event's numbers for one fill, with USD values at the oracle prices in force. */
function receipt(ctx: ActContext, fill: Fill): Intervention {
  const { fair, quoteUsd } = ctx.view
  const { side, amountIn, amountOut } = fill
  const edge = edgeOf(side, amountIn, amountOut, fair)
  const bounty = bountyOf(side, edge, fair, ctx.rules)
  const notional = notionalOf(side, amountIn, fair)
  const [coinAmount, quoteAmount] = side === 'buy' ? [amountOut, amountIn] : [amountIn, amountOut]
  return {
    t: ctx.moment.time,
    ledger: ctx.moment.ledger,
    trigger: ctx.trigger,
    side,
    amount_in: whole(amountIn),
    amount_out: whole(amountOut),
    notional_quote: whole(notional),
    notional_usd: round(usd(notional, quoteUsd), 6),
    avg_price: toNumber(spotPrice(coinAmount, quoteAmount, DECIMALS, DECIMALS), PRICE_DECIMALS),
    fair: toNumber(fair.lo, PRICE_DECIMALS),
    band_bps: activeBandBps(ctx.rules, ctx.t),
    s0_bps: deviationOf(fill.before, fair),
    s1_bps: deviationOf(fill.after, fair),
    edge_quote: whole(edge),
    edge_usd: round(usd(edge, quoteUsd), 6),
    bounty_quote: whole(bounty.quote),
    bounty_usd: round(usd(bounty.quote, quoteUsd), 6),
    limited_by: fill.limitedBy,
    raw: {
      amount_in: amountIn.toString(),
      amount_out: amountOut.toString(),
      fair_lo: fair.lo.toString(),
      fair_hi: fair.hi.toString(),
      edge: edge.toString(),
      bounty_quote: bounty.quote.toString(),
      bounty_paid: bounty.paid.toString(),
    },
  }
}

const lower = (a: bigint, b: bigint): bigint => (a < b ? a : b)

/** The treasury after a fill: pays the input, keeps the output minus the keeper's bounty. */
function settleTreasury(treasury: Treasury, fill: Fill, record: Intervention, fair: Fair) {
  const bounty = BigInt(record.raw.bounty_paid)
  const buy = fill.side === 'buy'
  const coin = treasury.coin + (buy ? fill.amountOut - bounty : -fill.amountIn)
  const quote = treasury.quote + (buy ? -fill.amountIn : fill.amountOut - bounty)
  return {
    day: treasury.day,
    spent: treasury.spent + notionalOf(fill.side, fill.amountIn, fair),
    coin,
    quote,
    lowestCoin: lower(treasury.lowestCoin, coin),
    lowestQuote: lower(treasury.lowestQuote, quote),
  }
}

/** One keeper check: rebalances while the pool is outside the band and the contract allows it. */
function act(kept: CpReserves, treasury: Treasury, ctx: ActContext): ActResult {
  const { rules, view, model } = ctx
  const band = bandPrices(view.fair, activeBandBps(rules, ctx.t))
  const day = Math.floor(ctx.t / DAY_SECONDS)
  let state: ActResult = {
    kept,
    treasury: day === treasury.day ? treasury : { ...treasury, day, spent: 0n },
    interventions: [],
    blocked: null,
  }
  for (let i = 0; i < MAX_REBALANCES_PER_CHECK; i++) {
    if (position(state.kept, band) === 'inside') return state
    if (view.blocked) return { ...state, blocked: view.blocked }
    const budget = lower(rules.maxTradeQuote, rules.dailyCapQuote - state.treasury.spent)
    if (budget <= 0n) return { ...state, blocked: 'daily_cap' }
    const sizing = sizeRebalance(model, state.kept, view.fair, band, budget)
    if (!sizing) return { ...state, blocked: 'no_size' }
    const swap = swapExactIn(model, state.kept, sizing.side === 'sell', sizing.amountIn)
    const fill: Fill = {
      ...sizing,
      amountOut: swap.amountOut,
      before: state.kept,
      after: swap.after,
    }
    const record = receipt(ctx, fill)
    state = {
      kept: swap.after,
      treasury: settleTreasury(state.treasury, fill, record, view.fair),
      interventions: [...state.interventions, record],
      blocked: null,
    }
  }
  return state
}

interface Exogenous {
  trades: number
  notionalUsd: number
  outputChangeUsd: number
}

interface RunState {
  prices: Prices
  observed: CpReserves
  kept: CpReserves
  treasury: Treasury
  rules: MandateRules | null
  openedAt: number | null
  firstLedger: number | null
  lastLedger: number | null
  exogenous: Exogenous
  blocked: Record<BlockReason, number>
  worstBeforeAction: number
  snapshots: Snapshot[]
  interventions: Intervention[]
}

/** Liquidity moves both reserves together, so the kept pool keeps its own price and scales by sqrt(k). */
function scaleLiquidity(kept: CpReserves, step: ReserveStep): CpReserves {
  const ratio = Math.sqrt(
    (Number(step.after.coin) * Number(step.after.quote)) /
      (Number(step.before.coin) * Number(step.before.quote)),
  )
  return {
    coin: BigInt(Math.round(Number(kept.coin) * ratio)),
    quote: BigInt(Math.round(Number(kept.quote) * ratio)),
  }
}

/** Replays the venue's own steps on the kept pool; exogenous swaps keep their recorded input. */
function applySteps(state: RunState, moment: Moment, venue: Venue, model: CpModel): RunState {
  return moment.steps.reduce((s, step) => {
    if (!step.swap) return { ...s, observed: step.after, kept: scaleLiquidity(s.kept, step) }
    const { coinIn, amountIn, amountOut } = step.swap
    const swap = swapExactIn(model, s.kept, coinIn, amountIn)
    const view = s.openedAt === null ? null : oracleView(venue, null, s.prices, moment.t)
    const exogenous = view
      ? {
          trades: s.exogenous.trades + 1,
          notionalUsd: s.exogenous.notionalUsd + usd(coinIn ? amountOut : amountIn, view.quoteUsd),
          outputChangeUsd:
            s.exogenous.outputChangeUsd +
            usd(swap.amountOut - amountOut, coinIn ? view.quoteUsd : view.coinUsd),
        }
      : s.exogenous
    return { ...s, observed: step.after, kept: swap.after, exogenous }
  }, state)
}

function triggerOf(moment: Moment, opening: boolean): Trigger {
  if (opening) return 'start'
  if (moment.steps.some((s) => s.swap)) return 'trade'
  if (moment.steps.length > 0) return 'liquidity'
  return moment.rounds.length > 0 ? 'oracle' : 'band'
}

function snapshotOf(state: RunState, fair: Fair, band: Band, t: number, model: CpModel) {
  const actionable = (r: CpReserves): boolean =>
    sizeRebalance(model, r, fair, band, NO_CAP) !== null
  return {
    t,
    bandBps: activeBandBps(state.rules!, t),
    observed: deviationOf(state.observed, fair),
    kept: deviationOf(state.kept, fair),
    observedOutside: position(state.observed, band) !== 'inside',
    keptOutside: position(state.kept, band) !== 'inside',
    observedActionable: actionable(state.observed),
    keptActionable: actionable(state.kept),
  }
}

/** One moment: oracle rounds and venue steps land, then the keeper checks the kept pool. */
function step(state: RunState, moment: Moment, input: ReplayInput, model: CpModel): RunState {
  const prices = moment.rounds.reduce(withRound, state.prices)
  const moved = applySteps({ ...state, prices }, moment, input.venue, model)
  const probe = oracleView(input.venue, null, prices, moment.t)
  if (!probe) return moved
  const opening = moved.openedAt === null
  const rules =
    moved.rules ?? input.rules ?? replayRules(input.venue, model, moved.kept, probe.fair)
  const view = oracleView(input.venue, rules, prices, moment.t)!
  const trigger = triggerOf(moment, opening)
  const band = bandPrices(view.fair, activeBandBps(rules, moment.t))
  const outside = position(moved.kept, band) !== 'inside'
  const before = deviationOf(moved.kept, view.fair)
  const acted = act(moved.kept, moved.treasury, {
    model,
    rules,
    view,
    t: moment.t,
    moment,
    trigger,
  })
  const next: RunState = {
    ...moved,
    rules,
    openedAt: moved.openedAt ?? moment.t,
    firstLedger: moved.firstLedger ?? moment.ledger,
    lastLedger: moment.ledger ?? moved.lastLedger,
    kept: acted.kept,
    treasury: acted.treasury,
    blocked: acted.blocked
      ? { ...moved.blocked, [acted.blocked]: moved.blocked[acted.blocked] + 1 }
      : moved.blocked,
    worstBeforeAction:
      outside && Math.abs(before) > Math.abs(moved.worstBeforeAction)
        ? before
        : moved.worstBeforeAction,
    interventions: [...moved.interventions, ...acted.interventions],
  }
  const snapshot = snapshotOf(next, view.fair, band, moment.t, model)
  return { ...next, snapshots: [...moved.snapshots, snapshot] }
}

/**
 * Event-driven counterfactual for one constant-product venue. The recorded swaps run in order on a
 * simulated pool with their recorded input amounts; after each ledger with events, and at each
 * band change, a Keel mandate rebalances under the contract's rules whenever the pool is outside
 * the band.
 */
export function replayVenue(input: ReplayInput): VenueReplay {
  const { venue, layout } = input
  const lastLedger = input.lastLedger ?? Number.POSITIVE_INFINITY
  const model = cpModel(venue, layout)
  const events = input.events.filter((e) => e.ledger <= lastLedger)
  const path = reservePath(venue, layout, events, input.start)
  const oracle = input.oracle.filter((e) => e.ledger <= lastLedger)
  const initial: RunState = {
    prices: new Map(),
    observed: path.start,
    kept: path.start,
    treasury: { day: -1, spent: 0n, coin: 0n, quote: 0n, lowestCoin: 0n, lowestQuote: 0n },
    rules: null,
    openedAt: null,
    firstLedger: null,
    lastLedger: null,
    exogenous: { trades: 0, notionalUsd: 0, outputChangeUsd: 0 },
    blocked: countBy(BLOCK_REASONS, []),
    worstBeforeAction: 0,
    snapshots: [],
    interventions: [],
  }
  const run = buildMoments(path.steps, oracle).reduce((s, m) => step(s, m, input, model), initial)
  const finalView = oracleView(venue, null, run.prices, Number.POSITIVE_INFINITY)
  const { rules, openedAt } = run
  if (!rules || openedAt === null || !finalView || run.snapshots.length === 0) {
    throw new Error(`${venue.id}: the oracle events never give a fair price`)
  }
  const end = run.snapshots.at(-1)!.t
  const swaps = path.steps.filter((s) => s.swap)
  const exact = swaps.filter(
    (s) => s.expected?.coin === s.after.coin && s.expected.quote === s.after.quote,
  )
  return {
    venue: venue.id,
    label: venue.label,
    kind: venue.kind,
    pool: venue.contract,
    coin: TOKENS[venue.coin].code,
    quote: TOKENS[venue.quote].code,
    fee_bps: layout.feeBps,
    protocol_fee_share_bps: layout.protocolShareBps,
    window: {
      start: isoSeconds(openedAt),
      end: isoSeconds(end),
      hours: round((end - openedAt) / 3600, 4),
      first_ledger: run.firstLedger ?? 0,
      last_ledger: run.lastLedger ?? 0,
    },
    mandate: mandateView(rules),
    reconstruction: {
      swaps: swaps.length,
      liquidity_steps: path.steps.length - swaps.length,
      exact_swaps: exact.length,
      start_reserves: pair(path.start),
      end_reserves_observed: pair(run.observed),
      end_reserves_kept: pair(run.kept),
    },
    observed: pathStats(run.snapshots, end, (s) => ({
      deviation: s.observed,
      outside: s.observedOutside,
      actionable: s.observedActionable,
    })),
    kept: {
      ...pathStats(run.snapshots, end, (s) => ({
        deviation: s.kept,
        outside: s.keptOutside,
        actionable: s.keptActionable,
      })),
      worst_before_action_bps: run.worstBeforeAction,
    },
    keel: keelTotals(run.interventions, run.treasury, run.blocked, rules, {
      coin: finalView.coinUsd,
      quote: finalView.quoteUsd,
    }),
    exogenous: {
      trades: run.exogenous.trades,
      notional_usd: round(run.exogenous.notionalUsd, 6),
      output_change_usd: round(run.exogenous.outputChangeUsd, 6),
    },
    series: downsample(run.snapshots, end, input.bucketSeconds ?? DEFAULT_BUCKET_SECONDS),
    interventions: run.interventions,
  }
}
