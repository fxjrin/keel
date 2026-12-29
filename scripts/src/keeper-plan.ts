import { scValToNative } from '@stellar/stellar-sdk'
import { type Fair, type Limits, type Swap, keeperTrade, payout } from './cp.js'
import { type Demo, type VenueView, laneMandate, venueViews } from './demo.js'
import { type MandateCaps, readMandateCaps, readState } from './keel.js'
import type { LaneId } from './lanes.js'
import { read, server } from './net.js'
import { addr } from './scval.js'

const DAY_S = 86_400n

export interface KeeperPlan {
  laneId: LaneId
  mandateId: number
  view: VenueView
  fair: Fair
  trade: Swap
  edge: bigint
  bounty: bigint
}

async function tokenAmount(
  caller: string,
  token: string,
  method: string,
  args: string[],
): Promise<bigint> {
  const value: unknown = scValToNative(await read(caller, token, method, args.map(addr)))
  if (typeof value !== 'bigint') throw new Error(`${method} on ${token} is not an integer`)
  return value
}

/** What the treasury can spend right now: the caps left today, its balances and allowances. */
export async function keeperLimits(
  demo: Demo,
  laneId: LaneId,
  mandateId: number,
  caps: MandateCaps,
): Promise<Limits> {
  const lane = demo.lane(laneId)
  const treasury = demo.keys.treasury.publicKey()
  const at = (token: string, method: string, args: string[]) =>
    tokenAmount(demo.caller, token, method, args)
  const [state, ledger, quoteHeld, quoteAllowed, coinHeld, coinAllowed] = await Promise.all([
    readState(demo.caller, demo.contract, mandateId),
    server.getLatestLedger(),
    at(lane.quote, 'balance', [treasury]),
    at(lane.quote, 'allowance', [treasury, demo.contract]),
    at(lane.coin, 'balance', [treasury]),
    at(lane.coin, 'allowance', [treasury, demo.contract]),
  ])
  const today = BigInt(ledger.closeTime) / DAY_S
  const spent = state.day === today ? state.spentQuote : 0n
  const dailyLeft = caps.dailyCapQuote - spent
  return {
    maxQuote: caps.maxTradeQuote < dailyLeft ? caps.maxTradeQuote : dailyLeft,
    quoteAvailable: quoteHeld < quoteAllowed ? quoteHeld : quoteAllowed,
    coinAvailable: coinHeld < coinAllowed ? coinHeld : coinAllowed,
  }
}

/**
 * The best rebalance on the lane: the venue outside the band whose keeper trade earns the
 * treasury the most edge. `fair.hi` is taken one unit above `fair.lo`, which is never looser
 * than the contract's own rounding.
 */
export async function planRebalance(
  demo: Demo,
  laneId: LaneId,
  venueIdx?: number,
): Promise<KeeperPlan | undefined> {
  const mandateId = demo.mandateId(laneMandate(laneId))
  const [views, caps] = await Promise.all([
    venueViews(demo, laneId),
    readMandateCaps(demo.caller, demo.contract, mandateId),
  ])
  const limits = await keeperLimits(demo, laneId, mandateId, caps)
  const plans = views
    .filter((view) => venueIdx === undefined || view.idx === venueIdx)
    .flatMap((view) => {
      const fair = { lo: view.status.fair, hi: view.status.fair + 1n }
      const trade = keeperTrade(
        view.venue,
        view.status.reserves,
        fair,
        BigInt(view.status.bandBps),
        limits,
      )
      if (!trade) return []
      const paid = payout(trade, fair, BigInt(caps.keeperShareBps), caps.keeperCapQuote)
      return [{ laneId, mandateId, view, fair, trade, ...paid }]
    })
  return plans.reduce<KeeperPlan | undefined>(
    (best, plan) => (best === undefined || plan.edge > best.edge ? plan : best),
    undefined,
  )
}
