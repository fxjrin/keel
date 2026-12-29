import {
  type Fair,
  type Limit,
  type Side,
  type TradePlan,
  type VenueModel,
  bandPrices,
  planRebalance,
  sideOf,
  spentToday,
} from '@keel/core'
import type { MandateStateView, MandateView, VenueRef, VenueStatus } from './keel.js'

/** What one keeper saw for one mandate at one ledger. */
export interface Snapshot {
  mandateId: number
  ledger: number
  closeTime: number
  mandate: MandateView
  state: MandateStateView
  statuses: readonly VenueStatus[]
  /** Fee of each Aquarius pool by address; Soroswap pairs always charge 0.30%. */
  aquariusFees: ReadonlyMap<string, bigint>
}

/** Venue index to the first ledger at which it was seen outside the band. */
export type OutsideSince = ReadonlyMap<number, number>

export interface Triaged {
  venueIdx: number
  status: VenueStatus
  side: Side | undefined
  /** First ledger at which this keeper may act; undefined inside the band. */
  readyAt: number | undefined
}

/** Treasury inventory the keel contract may pull: balance and allowance, whichever is lower. */
export interface Inventory {
  coin: bigint
  quote: bigint
}

export type Decision =
  | { kind: 'inside'; venueIdx: number; status: VenueStatus }
  | { kind: 'wait'; venueIdx: number; status: VenueStatus; side: Side; readyAt: number }
  | { kind: 'skip'; venueIdx: number; status: VenueStatus; side: Side; reason: Limit }
  | { kind: 'trade'; venueIdx: number; status: VenueStatus; plan: TradePlan }

/**
 * `status()` reports fair rounded down; the rounded-up value is at most one unit higher, and
 * assuming it is always higher only makes sell-side checks stricter.
 */
export const fairFromStatus = (status: VenueStatus): Fair => ({
  lo: status.fair,
  hi: status.fair + 1n,
})

export function venueModel(venue: VenueRef, aquariusFees: ReadonlyMap<string, bigint>): VenueModel {
  if (venue.kind === 'soroswap') return { kind: 'soroswap' }
  const feeBps = aquariusFees.get(venue.address)
  if (feeBps === undefined) throw new Error(`no fee known for Aquarius pool ${venue.address}`)
  return { kind: 'aquarius', feeBps }
}

/**
 * Finds the venues outside the band and when this keeper may act on each: a venue becomes ready
 * `delayLedgers` after it was first seen outside, which leaves earlier ledgers to other keepers.
 */
export function triage(
  snapshot: Snapshot,
  since: OutsideSince,
  delayLedgers: number,
): { triaged: Triaged[]; since: Map<number, number> } {
  const triaged = snapshot.statuses.map((status, venueIdx): Triaged => {
    const side = sideOf(status.reserves, bandPrices(fairFromStatus(status), status.bandBps))
    if (!side) return { venueIdx, status, side, readyAt: undefined }
    const first = since.get(venueIdx) ?? snapshot.ledger
    return { venueIdx, status, side, readyAt: first + delayLedgers }
  })
  const outside = triaged.flatMap((t): [number, number][] =>
    t.readyAt === undefined ? [] : [[t.venueIdx, since.get(t.venueIdx) ?? snapshot.ledger]],
  )
  return { triaged, since: new Map(outside) }
}

interface Pass {
  decisions: readonly Decision[]
  spent: bigint
  left: Inventory | undefined
}

function decideOne(snapshot: Snapshot, t: Triaged, pass: Pass): Pass {
  const { venueIdx, status, side, readyAt } = t
  const done = (decision: Decision): Pass => ({ ...pass, decisions: [...pass.decisions, decision] })
  if (side === undefined || readyAt === undefined) return done({ kind: 'inside', venueIdx, status })
  if (snapshot.ledger < readyAt) return done({ kind: 'wait', venueIdx, status, side, readyAt })
  const available = pass.left && (side === 'buy' ? pass.left.quote : pass.left.coin)
  const plan = planRebalance({
    venue: venueModel(status.venue, snapshot.aquariusFees),
    reserves: status.reserves,
    fair: fairFromStatus(status),
    bandBps: status.bandBps,
    terms: snapshot.mandate.terms,
    spentToday: pass.spent,
    ...(available === undefined ? {} : { available }),
  })
  if (plan.kind === 'skip') {
    return done(
      plan.reason === 'inside-band'
        ? { kind: 'inside', venueIdx, status }
        : { kind: 'skip', venueIdx, status, side: plan.side, reason: plan.reason },
    )
  }
  const left =
    pass.left &&
    (plan.side === 'buy'
      ? { ...pass.left, quote: pass.left.quote - plan.amountIn }
      : { ...pass.left, coin: pass.left.coin - plan.amountIn })
  return {
    decisions: [...pass.decisions, { kind: 'trade', venueIdx, status, plan }],
    spent: pass.spent + plan.notional,
    left,
  }
}

/**
 * Sizes a trade for every ready venue. Trades in one pass share the daily cap and the inventory,
 * so each plan sees what the ones before it would spend.
 */
export function decide(
  snapshot: Snapshot,
  triaged: readonly Triaged[],
  inventory: Inventory | undefined,
): readonly Decision[] {
  const start: Pass = {
    decisions: [],
    spent: spentToday(snapshot.state, snapshot.closeTime),
    left: inventory,
  }
  return triaged.reduce((pass, t) => decideOne(snapshot, t, pass), start).decisions
}
