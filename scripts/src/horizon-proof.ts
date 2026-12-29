import { StrKey, scValToNative, xdr } from '@stellar/stellar-sdk'
import { type JsonRecord, isRecord } from './deployment.js'

/** What one contract call did, as Horizon recorded it. */
export interface CallRecord {
  successful: boolean
  contract: string
  method: string
  args: readonly unknown[]
  transfers: readonly Transfer[]
}

export interface Transfer {
  from: string
  to: string
  amount: bigint
}

export interface FixClaim {
  keel: string
  treasury: string
  pool: string
  /** Soroswap pulls the input from the treasury straight into the pool. */
  paysPoolDirectly: boolean
  keeper: string
  mandateId: number
  venueIdx: number
  amountIn: bigint
  amountOut: bigint
  bounty: bigint
}

export interface RefusalClaim {
  keel: string
  keeper: string
  mandateId: number
  venueIdx: number
  side: number
  amountIn: bigint
}

const STROOP_DIGITS = 7

function text(record: JsonRecord, name: string): string {
  const value = record[name]
  if (typeof value !== 'string') throw new Error(`Horizon returned no ${name}`)
  return value
}

/** Horizon prints amounts with seven decimals; stroops keep the comparison exact. */
export function toStroops(amount: string): bigint {
  const match = /^(\d+)\.(\d{7})$/.exec(amount)
  if (!match) throw new Error(`unexpected amount ${amount}`)
  return BigInt(match[1]!) * 10n ** BigInt(STROOP_DIGITS) + BigInt(match[2]!)
}

function list(record: JsonRecord, name: string): JsonRecord[] {
  const value = record[name]
  if (!Array.isArray(value)) throw new Error(`Horizon returned no ${name}`)
  return value.filter(isRecord)
}

/** Reads the single contract call out of Horizon's `/transactions/{hash}/operations` reply. */
export function parseCall(reply: unknown): CallRecord {
  const embedded = isRecord(reply) && isRecord(reply._embedded) ? reply._embedded : {}
  const [operation] = list(embedded, 'records')
  if (!operation) throw new Error('Horizon returned no operation')
  const [contract, method, ...args] = list(operation, 'parameters').map((p): unknown =>
    scValToNative(xdr.ScVal.fromXDR(text(p, 'value'), 'base64')),
  )
  if (typeof contract !== 'string' || !StrKey.isValidContract(contract)) {
    throw new Error('the operation is not a contract call')
  }
  return {
    successful: operation.transaction_successful === true,
    contract,
    method: String(method),
    args,
    transfers: (operation.asset_balance_changes
      ? list(operation, 'asset_balance_changes')
      : []
    ).map((t) => ({
      from: text(t, 'from'),
      to: text(t, 'to'),
      amount: toStroops(text(t, 'amount')),
    })),
  }
}

const BUY = 0

const mismatch = (what: string, found: unknown, expected: unknown): string[] =>
  found === expected ? [] : [`${what} is ${String(found)}, expected ${String(expected)}`]

function inputSteps({ treasury, keel, pool, amountIn, paysPoolDirectly }: FixClaim) {
  if (paysPoolDirectly) {
    return [{ what: 'treasury to pool', from: treasury, to: pool, amount: amountIn }]
  }
  return [
    { what: 'treasury to Keel', from: treasury, to: keel, amount: amountIn },
    { what: 'Keel to pool', from: keel, to: pool, amount: amountIn },
  ]
}

/** Every way the ledger disagrees with a claimed fix; empty when it all matches. */
export function fixProblems(call: CallRecord, claim: FixClaim): string[] {
  const steps = [
    ...inputSteps(claim),
    { what: 'pool to Keel', from: claim.pool, to: claim.keel, amount: claim.amountOut },
    { what: 'Keel to keeper', from: claim.keel, to: claim.keeper, amount: claim.bounty },
    {
      what: 'Keel to treasury',
      from: claim.keel,
      to: claim.treasury,
      amount: claim.amountOut - claim.bounty,
    },
  ]
  return [
    ...mismatch('success', call.successful, true),
    ...callProblems(call, { ...claim, side: BUY }),
    ...mismatch('number of transfers', call.transfers.length, steps.length),
    ...steps.flatMap((step) => {
      // A keeper that is also the treasury receives two payments between the same accounts.
      const between = call.transfers.filter((t) => t.from === step.from && t.to === step.to)
      const found = between.find((t) => t.amount === step.amount) ?? between[0]
      return mismatch(`the transfer ${step.what}`, found?.amount, step.amount)
    }),
  ]
}

function callProblems(call: CallRecord, claim: RefusalClaim): string[] {
  const [keeper, mandateId, venueIdx, side, amountIn] = call.args
  return [
    ...mismatch('the contract', call.contract, claim.keel),
    ...mismatch('the method', call.method, 'rebalance'),
    ...mismatch('the keeper', keeper, claim.keeper),
    ...mismatch('the mandate', mandateId, claim.mandateId),
    ...mismatch('the pool index', venueIdx, claim.venueIdx),
    ...mismatch('the side', side, claim.side),
    ...mismatch('the amount in', amountIn, claim.amountIn),
  ]
}

/** Every way the ledger disagrees with a claimed refusal; empty when it failed as claimed. */
export function refusalProblems(call: CallRecord, claim: RefusalClaim): string[] {
  return [
    ...mismatch('success', call.successful, false),
    ...callProblems(call, claim),
    ...mismatch('number of transfers', call.transfers.length, 0),
  ]
}
