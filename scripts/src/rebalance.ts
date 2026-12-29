import type { Keypair } from '@stellar/stellar-sdk'
import {
  type Demo,
  cliOptions,
  loadDemo,
  recordKeel,
  runCli,
  venueViews,
  withEntry,
} from './demo.js'
import { isRecord } from './deployment.js'
import { type RebalanceCall, parseReceipt, rebalanceArgs } from './keel.js'
import { planRebalance } from './keeper-plan.js'
import { type LaneId, parseLaneId } from './lanes.js'
import { invoke, log } from './net.js'

const USAGE =
  'usage: pnpm --filter @keel/scripts rebalance -- [--lane a|b] [--venue aquarius|soroswap]'

// a Reflector tick between simulation and the ledger moves the price entry out of the footprint
const SUBMIT_ATTEMPTS = 2

/** Plans and submits the best trade, planning again once if the first submission fails. */
async function submitBest(demo: Demo, keeper: Keypair, laneId: LaneId, venueIdx?: number) {
  for (let attempt = 1; ; attempt++) {
    const plan = await planRebalance(demo, laneId, venueIdx)
    if (!plan) return undefined
    const call: RebalanceCall = {
      keeper: keeper.publicKey(),
      id: plan.mandateId,
      venueIdx: plan.view.idx,
      side: plan.trade.side,
      amountIn: plan.trade.amountIn,
      minOut: plan.trade.amountOut,
    }
    log(
      `keeper ${call.keeper} ${call.side}s on venue ${call.venueIdx}: ${call.amountIn} in, ` +
        `${call.minOut} out, expected edge ${plan.edge} and bounty ${plan.bounty}`,
    )
    try {
      return {
        plan,
        call,
        sent: await invoke(keeper, demo.contract, 'rebalance', rebalanceArgs(call)),
      }
    } catch (error) {
      if (attempt >= SUBMIT_ATTEMPTS) throw error
      log(`retrying with a fresh plan: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

const VENUE_NAMES = { aquarius: 'Aquarius', soroswap: 'Soroswap' } as const

/** One keeper pass from the hosted keeper account: size, simulate and submit the best trade. */
async function main(): Promise<void> {
  const options = cliOptions(['lane', 'venue'] as const)
  const laneId = parseLaneId(options.lane)
  const demo = loadDemo()
  const views = await venueViews(demo, laneId)
  for (const view of views) {
    log(
      `lane ${laneId} venue ${view.idx} ${view.venue.kind}: ${view.status.deviationBps} bps from fair, ` +
        `band ${view.status.bandBps} bps`,
    )
  }
  const venue =
    options.venue === undefined ? undefined : views.find((v) => v.venue.kind === options.venue)
  if (options.venue !== undefined && !venue)
    throw new Error(`no ${options.venue} venue on lane ${laneId}\n${USAGE}`)
  const keeper = demo.keys.keeperHosted
  const submitted = await submitBest(demo, keeper, laneId, venue?.idx)
  if (!submitted) {
    log('no venue is outside the band with a trade the contract would accept')
    return
  }
  const { plan, call, sent } = submitted
  if (!sent.returnValue) throw new Error(`rebalance ${sent.hash} returned no receipt`)
  const receipt = parseReceipt(sent.returnValue)
  log(
    `rebalanced in tx ${sent.hash}: ${receipt.s0Bps} -> ${receipt.s1Bps} bps, edge ${receipt.edge}, ` +
      `bounty ${receipt.bounty}`,
  )
  const label = `lane${laneId.toUpperCase()}${VENUE_NAMES[plan.view.venue.kind]}`
  const entry = {
    tx: sent.hash,
    keeper: call.keeper,
    mandateId: call.id,
    venueIdx: call.venueIdx,
    side: call.side,
    receipt,
  }
  // the first receipt per lane and venue stays as the proof; later passes only log
  await recordKeel('firstRebalance', (current) =>
    isRecord(current) && label in current ? current : withEntry(label, entry)(current),
  )
}

await runCli(main)
