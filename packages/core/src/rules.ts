import { BPS, PRICE_SCALE, mulDivCeil, mulDivFloor } from './fixed.js'
import { type Fair, type Reserves, type Side, bandPrices, deviationBps, sideOf } from './price.js'
import { type VenueModel, fill } from './venue.js'

/** The mandate fields that bound one rebalance; amounts in raw quote units. */
export interface MandateTerms {
  maxTradeQuote: bigint
  dailyCapQuote: bigint
  keeperShareBps: bigint
  keeperCapQuote: bigint
}

/** `edge` and `bountyQuote` in quote units; `bounty` in the asset the treasury received. */
export interface Payout {
  edge: bigint
  bountyQuote: bigint
  bounty: bigint
}

/** Everything `rebalance` reads, as plain values. `spentToday` is the quote already spent today. */
export interface RebalanceRequest {
  venue: VenueModel
  reserves: Reserves
  fair: Fair
  bandBps: bigint
  terms: MandateTerms
  spentToday: bigint
  side: Side
  amountIn: bigint
  minOut: bigint
}

/** The contract's receipt plus the notional counted against the caps and the venue's reserves after. */
export interface Receipt extends Payout {
  amountIn: bigint
  amountOut: bigint
  fair: bigint
  s0Bps: bigint
  s1Bps: bigint
  notional: bigint
  after: Reserves
}

/**
 * Keel errors the rules can raise. `ShortOutput` covers any output below `minOut`: keel raises it
 * for a Soroswap pair, while an Aquarius pool fails first with its own error 2006.
 */
export type RebalanceError =
  | 'InvalidAmount'
  | 'EmptyVenue'
  | 'InsideBand'
  | 'WrongSide'
  | 'TradeCapExceeded'
  | 'DailyCapExceeded'
  | 'ShortOutput'
  | 'Overshoot'
  | 'ExecutionOutsideBand'

export type RebalanceResult = { ok: true; receipt: Receipt } | { ok: false; error: RebalanceError }

const DAY_S = 86_400n

/** Trade size counted against the caps: a buy's input, or a sell's input valued at fair hi. */
export function notionalQuote(side: Side, amountIn: bigint, fair: Fair): bigint {
  return side === 'buy' ? amountIn : mulDivCeil(amountIn, fair.hi, PRICE_SCALE)
}

/** Quote spent so far in the UTC day of `timestampS`; the stored spend resets on a new day. */
export function spentToday(state: { day: bigint; spentQuote: bigint }, timestampS: number): bigint {
  return state.day === BigInt(timestampS) / DAY_S ? state.spentQuote : 0n
}

/** Edge at fair and the keeper's share of it, rounded against the keeper as the contract does. */
export function payout(
  side: Side,
  amountIn: bigint,
  out: bigint,
  fair: Fair,
  terms: MandateTerms,
): Payout {
  const edge =
    side === 'buy'
      ? mulDivFloor(out, fair.lo, PRICE_SCALE) - amountIn
      : out - mulDivCeil(amountIn, fair.hi, PRICE_SCALE)
  const shared = mulDivFloor(edge, terms.keeperShareBps, BPS)
  const bountyQuote = shared < terms.keeperCapQuote ? shared : terms.keeperCapQuote
  const bounty = side === 'buy' ? mulDivFloor(bountyQuote, PRICE_SCALE, fair.hi) : bountyQuote
  return { edge, bountyQuote, bounty }
}

const fail = (error: RebalanceError): RebalanceResult => ({ ok: false, error })

/** Pre-trade checks of `rebalance`, in the contract's order. */
function precheck(req: RebalanceRequest): RebalanceError | undefined {
  if (req.amountIn <= 0n || req.minOut <= 0n) return 'InvalidAmount'
  if (req.reserves.coin <= 0n || req.reserves.quote <= 0n) return 'EmptyVenue'
  const allowed = sideOf(req.reserves, bandPrices(req.fair, req.bandBps))
  if (!allowed) return 'InsideBand'
  if (allowed !== req.side) return 'WrongSide'
  const notional = notionalQuote(req.side, req.amountIn, req.fair)
  if (notional > req.terms.maxTradeQuote) return 'TradeCapExceeded'
  if (req.spentToday + notional > req.terms.dailyCapQuote) return 'DailyCapExceeded'
  return undefined
}

/**
 * Runs `rebalance` against a model of the venue: the same checks in the same order, with the
 * output measured the way the contract measures it. Oracle gates and token allowances are not
 * modeled.
 */
export function simulateRebalance(req: RebalanceRequest): RebalanceResult {
  const refused = precheck(req)
  if (refused) return fail(refused)
  const { side, amountIn, fair } = req
  const swap = fill(req.venue, req.reserves, side, amountIn, req.minOut)
  if (!swap) return fail('ShortOutput')
  const { out, after } = swap
  const crossed =
    side === 'buy'
      ? after.quote * PRICE_SCALE > fair.lo * after.coin
      : after.quote * PRICE_SCALE < fair.hi * after.coin
  if (crossed) return fail('Overshoot')
  const band = bandPrices(fair, req.bandBps)
  const worse =
    side === 'buy'
      ? amountIn * PRICE_SCALE > band.buyLimit * out
      : out * PRICE_SCALE < band.sellLimit * amountIn
  if (worse) return fail('ExecutionOutsideBand')
  return {
    ok: true,
    receipt: {
      amountIn,
      amountOut: out,
      fair: fair.lo,
      s0Bps: deviationBps(req.reserves, fair.lo),
      s1Bps: deviationBps(after, fair.lo),
      notional: notionalQuote(side, amountIn, fair),
      after,
      ...payout(side, amountIn, out, fair, req.terms),
    },
  }
}
