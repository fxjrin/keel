import { parseArgs } from 'node:util'
import { type Keys, loadOrCreateKeys, publicKeys } from './accounts.js'
import {
  type PreviousDeployment,
  type TxLog,
  createTxLog,
  formatDeployment,
  isRecord,
  readDeployment,
  writeDeployment,
} from './deployment.js'
import { type VenueStatus, readStatus } from './keel.js'
import { type Lane, type LaneId, type LaneVenue, readLane } from './lanes.js'
import type { MandateName } from './mandates.js'

/** Everything a demo command needs: keys, the deployed contract, mandates and lanes. */
export interface Demo {
  keys: Keys
  deployment: PreviousDeployment
  contract: string
  txs: TxLog
  caller: string
  mandateId: (name: MandateName) => number
  lane: (id: LaneId) => Lane
}

export function loadDemo(): Demo {
  const { keys } = loadOrCreateKeys()
  const deployment = readDeployment()
  if (deployment.accounts?.deployer !== publicKeys(keys).deployer) {
    throw new Error('deployments/testnet.json belongs to other keys; run pnpm setup:testnet first')
  }
  const keel = isRecord(deployment.keel) ? deployment.keel : {}
  const contract = keel.contractId
  if (typeof contract !== 'string') throw new Error('keel is not deployed; run pnpm setup:testnet')
  const mandates = isRecord(keel.mandates) ? keel.mandates : {}
  return {
    keys,
    deployment,
    contract,
    txs: createTxLog(deployment.txs ?? {}),
    caller: keys.deployer.publicKey(),
    mandateId: (name) => {
      const record = mandates[name]
      const id = isRecord(record) ? record.id : undefined
      if (typeof id !== 'number')
        throw new Error(`mandate ${name} is not set; run pnpm setup:testnet`)
      return id
    },
    lane: (id) => readLane(deployment, id),
  }
}

/** Rewrites one section of the keel record from what the file holds now. */
export async function recordKeel(
  section: string,
  update: (current: unknown) => unknown,
): Promise<void> {
  const keel = readDeployment().keel
  const current = isRecord(keel) ? keel : {}
  writeDeployment({ keel: { ...current, [section]: update(current[section]) } })
  await formatDeployment()
}

/** Merges `value` under `key` into a section that holds one entry per lane or attempt. */
export const withEntry =
  (key: string, value: unknown) =>
  (current: unknown): Record<string, unknown> => ({
    ...(isRecord(current) ? current : {}),
    [key]: value,
  })

export const laneMandate = (id: LaneId): MandateName => (id === 'a' ? 'laneA' : 'laneB')

export interface VenueView {
  idx: number
  venue: LaneVenue
  status: VenueStatus
}

/** Keel's view of every venue of the lane's mandate, matched to the lane's venue config. */
export async function venueViews(demo: Demo, laneId: LaneId): Promise<VenueView[]> {
  const lane = demo.lane(laneId)
  const statuses = await readStatus(demo.caller, demo.contract, demo.mandateId(laneMandate(laneId)))
  return statuses.map((status, idx) => {
    const venue = lane.venues.find((v) => v.address === status.venue.address)
    if (!venue) throw new Error(`mandate venue ${status.venue.address} is not in lane ${laneId}`)
    return { idx, venue, status }
  })
}

/** Reads `--name value` options after an optional leading `--` that pnpm passes through. */
export function cliOptions<T extends string>(names: readonly T[]): Partial<Record<T, string>> {
  const args = process.argv.slice(2).filter((arg, i) => !(i === 0 && arg === '--'))
  const { values } = parseArgs({
    args,
    options: Object.fromEntries(names.map((name) => [name, { type: 'string' as const }])),
    strict: true,
  })
  return values as Partial<Record<T, string>>
}

export async function runCli(main: () => Promise<void>): Promise<void> {
  await main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
