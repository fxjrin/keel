import { type Keypair, scValToNative } from '@stellar/stellar-sdk'
import { type TxLog, isRecord } from './deployment.js'
import type { KeelContract } from './keel-deploy.js'
import { type Mandate, mandateScVal, readMandateXdr } from './keel.js'
import type { Lane, LaneVenue } from './lanes.js'
import { BPS, UNIT } from './math.js'
import { invoke, log, maxEntryTtl, read, server } from './net.js'
import { addr, i128, u32 } from './scval.js'

const LEDGERS_PER_DAY = 17_280
// an allowance this close to expiry, or below half its amount, is approved again
const ALLOWANCE_RENEW_LEDGERS = 30 * LEDGERS_PER_DAY
// keeps the expiry valid when the approve lands a few ledgers after it was built
const EXPIRY_MARGIN_LEDGERS = 100

/** Mandate terms per lane, before the lane's tokens, feeds and venues are filled in. */
type Terms = Omit<
  Mandate,
  'treasury' | 'coin' | 'quote' | 'fxFeed' | 'quoteFeed' | 'crossFeed' | 'venues'
>

const LANE_B_TERMS: Terms = {
  maxAgeS: 900n,
  maxSourceGapBps: 0,
  quoteDepegBps: 100,
  bandBps: 50,
  weekendBandBps: 100,
  maxTradeQuote: 50n * UNIT,
  dailyCapQuote: 500n * UNIT,
  keeperShareBps: 2_000,
  keeperCapQuote: 1n * UNIT,
}

// Lane A holds about 1 EURC of treasury inventory, so its caps are micro.
const LANE_A_TERMS: Terms = {
  maxAgeS: 900n,
  maxSourceGapBps: 75,
  quoteDepegBps: 100,
  bandBps: 50,
  weekendBandBps: 100,
  maxTradeQuote: UNIT / 2n,
  dailyCapQuote: 2n * UNIT,
  keeperShareBps: 1_000,
  keeperCapQuote: UNIT / 100n,
}

// Reflector publishes every 300 s, so a 1 s limit makes every read stale: the rogue demo's mandate.
const STALE_DEMO_TERMS: Terms = {
  ...LANE_B_TERMS,
  maxAgeS: 1n,
  maxTradeQuote: 1n * UNIT,
  dailyCapQuote: 1n * UNIT,
  keeperCapQuote: UNIT / 10n,
}

export type MandateName = 'laneB' | 'laneA' | 'staleDemo'

export interface MandateRecord {
  id: number
  contractId: string
  lane: 'a' | 'b'
  purpose: string
  terms: Omit<Mandate, 'crossFeed'> & { crossFeed: Mandate['crossFeed'] | null }
  venues: readonly { idx: number; kind: LaneVenue['kind']; address: string; feeBps: number }[]
}

export interface AllowanceRecord {
  name: string
  token: string
  amount: bigint
  expirationLedger: number
  contractId: string
}

interface Plan {
  name: MandateName
  lane: Lane
  terms: Terms
  venues: readonly LaneVenue[]
  purpose: string
}

function mandateFor(treasury: string, plan: Plan): Mandate {
  return {
    ...plan.terms,
    treasury,
    coin: plan.lane.coin,
    quote: plan.lane.quote,
    fxFeed: plan.lane.fxFeed,
    quoteFeed: plan.lane.quoteFeed,
    crossFeed: plan.lane.crossFeed,
    venues: plan.venues.map(({ kind, address }) => ({ kind, address })),
  }
}

/**
 * A keeper who sandwiches a rebalance from the band edge loses money while
 * keeper_share * band <= pool_fee; the weekend band is the wider one, so it is the one checked.
 */
export function assertSandwichSafe(terms: Terms, venues: readonly LaneVenue[]): void {
  for (const venue of venues) {
    const exposure = BigInt(terms.keeperShareBps) * BigInt(terms.weekendBandBps)
    if (exposure > venue.feeBps * BPS) {
      throw new Error(
        `keeper share ${terms.keeperShareBps} bps with a ${terms.weekendBandBps} bps band ` +
          `breaks the sandwich bound on ${venue.address} (fee ${venue.feeBps} bps)`,
      )
    }
  }
}

export function mandatePlans(laneA: Lane, laneB: Lane): Plan[] {
  const laneBAquarius = laneB.venues.filter((venue) => venue.kind === 'aquarius')
  return [
    {
      name: 'laneB',
      lane: laneB,
      terms: LANE_B_TERMS,
      venues: laneB.venues,
      purpose: 'Lane B peg keeping',
    },
    {
      name: 'laneA',
      lane: laneA,
      terms: LANE_A_TERMS,
      venues: laneA.venues,
      purpose: 'Lane A peg keeping',
    },
    {
      name: 'staleDemo',
      lane: laneB,
      terms: STALE_DEMO_TERMS,
      venues: laneBAquarius,
      purpose: 'rogue demo: max_age_s 1, so every rebalance fails with StaleOracle',
    },
  ]
}

async function ensureMandate(
  treasury: Keypair,
  keel: KeelContract,
  plan: Plan,
  recorded: unknown,
  txs: TxLog,
): Promise<MandateRecord> {
  assertSandwichSafe(plan.terms, plan.venues)
  const mandate = mandateFor(treasury.publicKey(), plan)
  const wanted = mandateScVal(mandate).toXDR('base64')
  const previousId =
    isRecord(recorded) && recorded.contractId === keel.contractId && typeof recorded.id === 'number'
      ? recorded.id
      : undefined
  const record = (id: number): MandateRecord => ({
    id,
    contractId: keel.contractId,
    lane: plan.lane.id,
    purpose: plan.purpose,
    terms: { ...mandate, crossFeed: mandate.crossFeed ?? null },
    venues: plan.venues.map((venue, idx) => ({
      idx,
      kind: venue.kind,
      address: venue.address,
      feeBps: Number(venue.feeBps),
    })),
  })
  const stored =
    previousId === undefined
      ? undefined
      : await readMandateXdr(treasury.publicKey(), keel.contractId, previousId)
  if (previousId !== undefined && stored === wanted) {
    log(`mandate ${plan.name} is id ${previousId}, unchanged`)
    return record(previousId)
  }
  if (previousId !== undefined && stored !== undefined) {
    log(`updating mandate ${plan.name} (id ${previousId})`)
    const sent = await invoke(treasury, keel.contractId, 'update_mandate', [
      u32(previousId),
      mandateScVal(mandate),
    ])
    txs.record(`keel.mandate.${plan.name}.update`, sent.hash)
    return record(previousId)
  }
  const sent = await invoke(treasury, keel.contractId, 'set_mandate', [
    addr(treasury.publicKey()),
    mandateScVal(mandate),
  ])
  const id: unknown = sent.returnValue ? scValToNative(sent.returnValue) : undefined
  if (typeof id !== 'number') throw new Error(`set_mandate ${sent.hash} returned no id`)
  txs.record(`keel.mandate.${plan.name}`, sent.hash)
  log(`set mandate ${plan.name}: id ${id}`)
  return record(id)
}

export async function ensureMandates(
  treasury: Keypair,
  keel: KeelContract,
  plans: readonly Plan[],
  recorded: unknown,
  txs: TxLog,
): Promise<Record<MandateName, MandateRecord>> {
  const previous = isRecord(recorded) ? recorded : {}
  let records: Partial<Record<MandateName, MandateRecord>> = {}
  for (const plan of plans) {
    const record = await ensureMandate(treasury, keel, plan, previous[plan.name], txs)
    records = { ...records, [plan.name]: record }
  }
  const { laneA, laneB, staleDemo } = records
  if (!laneA || !laneB || !staleDemo) throw new Error('a mandate plan is missing')
  return { laneA, laneB, staleDemo }
}

export interface AllowanceTarget {
  name: string
  token: string
  amount: bigint
}

/** The treasury inventory keel may draw on; the quote allowance is shared by both lanes. */
export function allowanceTargets(laneA: Lane, laneB: Lane): AllowanceTarget[] {
  return [
    { name: 'usdc', token: laneB.quote, amount: 1_000n * UNIT },
    { name: 'tbrl', token: laneB.coin, amount: 100_000n * UNIT },
    { name: 'eurc', token: laneA.coin, amount: 1n * UNIT },
  ]
}

async function allowance(treasury: string, token: string, spender: string): Promise<bigint> {
  const value: unknown = scValToNative(
    await read(treasury, token, 'allowance', [addr(treasury), addr(spender)]),
  )
  if (typeof value !== 'bigint') throw new Error(`allowance on ${token} is not an integer`)
  return value
}

/** The recorded expiry, when the record belongs to this contract and amount. */
function recordedExpiry(
  old: unknown,
  keel: KeelContract,
  target: AllowanceTarget,
): number | undefined {
  if (!isRecord(old) || old.contractId !== keel.contractId || old.token !== target.token)
    return undefined
  if (old.amount !== target.amount.toString()) return undefined
  return typeof old.expirationLedger === 'number' ? old.expirationLedger : undefined
}

/**
 * Approves keel on each token for its target amount with an expiry close to the network's
 * longest entry lifetime. Funds stay in the treasury; the allowance caps what keel can pull.
 */
export async function ensureAllowances(
  treasury: Keypair,
  keel: KeelContract,
  targets: readonly AllowanceTarget[],
  recorded: unknown,
  txs: TxLog,
): Promise<Record<string, AllowanceRecord>> {
  const previous = isRecord(recorded) ? recorded : {}
  const [{ sequence }, maxTtl] = await Promise.all([server.getLatestLedger(), maxEntryTtl()])
  const expirationLedger = sequence + maxTtl - 1 - EXPIRY_MARGIN_LEDGERS
  let records: Record<string, AllowanceRecord> = {}
  for (const target of targets) {
    const expiry = recordedExpiry(previous[target.name], keel, target)
    const left = await allowance(treasury.publicKey(), target.token, keel.contractId)
    const keep =
      expiry !== undefined &&
      expiry - sequence > ALLOWANCE_RENEW_LEDGERS &&
      left * 2n >= target.amount
    if (keep) {
      records = {
        ...records,
        [target.name]: { ...target, expirationLedger: expiry, contractId: keel.contractId },
      }
      continue
    }
    log(
      `treasury approves keel for ${target.amount} ${target.name} units until ledger ${expirationLedger}`,
    )
    const sent = await invoke(treasury, target.token, 'approve', [
      addr(treasury.publicKey()),
      addr(keel.contractId),
      i128(target.amount),
      u32(expirationLedger),
    ])
    txs.record(`keel.approve.${target.name}`, sent.hash)
    records = {
      ...records,
      [target.name]: { ...target, expirationLedger, contractId: keel.contractId },
    }
  }
  return records
}
