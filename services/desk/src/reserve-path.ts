import { type CpModel, type CpReserves, settle, unsettle } from './cp.js'
import type { StoredEvent } from './events.js'
import type { VenueLayout } from './reads.js'
import { parseReserveUpdates, parseTrades } from './trades.js'
import { TOKENS, type Venue } from './venues.js'

export interface SwapRecord {
  coinIn: boolean
  amountIn: bigint
  amountOut: bigint
}

/** One reserve change of a constant-product venue, in event order. */
export interface ReserveStep {
  /** Id of the update_reserves or sync event. */
  id: string
  ledger: number
  time: string
  txHash: string
  kind: 'swap' | 'liquidity'
  swap: SwapRecord | null
  before: CpReserves
  /** Reserves the venue reported after the step. */
  after: CpReserves
  /** Reserves the pool math gives for `before` plus the recorded swap; null for liquidity. */
  expected: CpReserves | null
}

export interface ReservePath {
  start: CpReserves
  steps: ReserveStep[]
}

export function cpModel(venue: Venue, layout: VenueLayout): CpModel {
  if (venue.kind !== 'aquarius-cp' && venue.kind !== 'soroswap') {
    throw new Error(`${venue.id} is not a constant-product venue`)
  }
  return { kind: venue.kind, feeBps: layout.feeBps, protocolShareBps: layout.protocolShareBps }
}

/** The swap whose reserves the event at `index` reports: Aquarius trade before it, Soroswap swap after. */
function swapAt(
  venue: Venue,
  layout: VenueLayout,
  events: readonly StoredEvent[],
  index: number,
): SwapRecord | null {
  const event = events[index]!
  const pair = venue.kind === 'soroswap' ? [event, events[index + 1]] : [events[index - 1], event]
  const sameTx = pair.filter((e): e is StoredEvent => e?.txHash === event.txHash)
  if (sameTx.length !== 2) return null
  const [trade] = parseTrades(venue.kind, layout.tokens, sameTx)
  if (!trade) return null
  return {
    coinIn: trade.tokenIn === TOKENS[venue.coin].contract,
    amountIn: trade.amountIn,
    amountOut: trade.amountOut,
  }
}

/**
 * Every reserve change of the venue, each paired with the swap that caused it. Without `start`
 * (reserves in token order), the reserves before the first event are recovered from its swap.
 */
export function reservePath(
  venue: Venue,
  layout: VenueLayout,
  events: readonly StoredEvent[],
  start?: readonly bigint[],
): ReservePath {
  const model = cpModel(venue, layout)
  const coinIndex = layout.tokens.indexOf(TOKENS[venue.coin].contract)
  const toCp = (reserves: readonly bigint[]): CpReserves => ({
    coin: reserves[coinIndex]!,
    quote: reserves[1 - coinIndex]!,
  })
  const reported = events.flatMap((event, index) => {
    const [update] = parseReserveUpdates(venue.kind, [event])
    return update
      ? [{ event, after: toCp(update.reserves), swap: swapAt(venue, layout, events, index) }]
      : []
  })
  const first = reported[0]
  const initial = start
    ? toCp(start)
    : first?.swap
      ? unsettle(model, first.after, first.swap.coinIn, first.swap.amountIn, first.swap.amountOut)
      : null
  if (!initial) {
    throw new Error(
      `${venue.id}: no swap opens the event log, so the starting reserves are unknown`,
    )
  }
  const steps = reported.map(({ event, after, swap }, index): ReserveStep => {
    const before = reported[index - 1]?.after ?? initial
    return {
      id: event.id,
      ledger: event.ledger,
      time: event.ledgerClosedAt,
      txHash: event.txHash,
      kind: swap ? 'swap' : 'liquidity',
      swap,
      before,
      after,
      expected: swap ? settle(model, before, swap.coinIn, swap.amountIn, swap.amountOut) : null,
    }
  })
  return { start: initial, steps }
}

/** Reserves in force at the end of `ledger`. */
export function reservesAtLedger(path: ReservePath, ledger: number): CpReserves {
  return path.steps.filter((s) => s.ledger <= ledger).at(-1)?.after ?? path.start
}
