import type { Keys } from './accounts.js'
import { type PreviousDeployment, type TxLog, isRecord } from './deployment.js'
import { BUILD_COMMAND, ensureKeel, ensureLongTtl, keelCodeKeys } from './keel-deploy.js'
import { mandateKey, stateKey } from './keel.js'
import { readLane } from './lanes.js'
import { allowanceTargets, ensureAllowances, ensureMandates, mandatePlans } from './mandates.js'
import { LONG_TTL_LEDGERS } from './net.js'

export interface KeelSetupContext {
  keys: Keys
  deployment: PreviousDeployment
  txs: TxLog
}

/**
 * Deploys keel, approves it on the treasury's tokens and sets the lane mandates. Every step
 * is skipped when the chain already matches, so the result is the same on every rerun.
 */
export async function setupKeel(ctx: KeelSetupContext): Promise<Record<string, unknown>> {
  const { keys, deployment, txs } = ctx
  const recorded = isRecord(deployment.keel) ? deployment.keel : {}
  const keel = await ensureKeel(keys.deployer, recorded, txs)
  const sameContract = recorded.contractId === keel.contractId
  const laneA = readLane(deployment, 'a')
  const laneB = readLane(deployment, 'b')
  const allowances = await ensureAllowances(
    keys.treasury,
    keel,
    allowanceTargets(laneA, laneB),
    recorded.allowances,
    txs,
  )
  const mandates = await ensureMandates(
    keys.treasury,
    keel,
    mandatePlans(laneA, laneB),
    recorded.mandates,
    txs,
  )
  const ids = Object.values(mandates).map((m) => m.id)
  const ttl = await ensureLongTtl(keys.deployer, [
    ...keelCodeKeys(keel),
    ...ids.flatMap((id) => [mandateKey(keel.contractId, id), stateKey(keel.contractId, id)]),
  ])
  txs.record('keel.ttl', ttl.hash)
  // demo receipts from an earlier contract no longer describe this one
  const demo = sameContract
    ? { noise: recorded.noise, rogue: recorded.rogue, firstRebalance: recorded.firstRebalance }
    : {}
  return {
    ...demo,
    ...keel,
    build: BUILD_COMMAND.join(' '),
    ttl: { extendToLedgers: LONG_TTL_LEDGERS, liveUntilLedger: ttl.liveUntilLedger },
    allowances,
    mandates,
  }
}
