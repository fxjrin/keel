import type { MandateTerms, Reserves, Side } from '@keel/core'
import { Address, Operation, nativeToScVal, scValToNative, type xdr } from '@stellar/stellar-sdk'

/** An allowlisted venue as the contract stores it. */
export interface VenueRef {
  kind: 'soroswap' | 'aquarius'
  address: string
}

/** One entry of `status(id)`. */
export interface VenueStatus {
  venue: VenueRef
  fair: bigint
  spot: bigint
  deviationBps: bigint
  bandBps: bigint
  reserves: Reserves
}

/** The parts of `mandate(id)` a keeper acts on. */
export interface MandateView {
  treasury: string
  coin: string
  quote: string
  /** Distance from fair the issuer allows on weekdays. */
  bandBps: number
  terms: MandateTerms
}

export interface MandateStateView {
  paused: boolean
  day: bigint
  spentQuote: bigint
}

export interface ReceiptView {
  amountIn: bigint
  amountOut: bigint
  fair: bigint
  s0Bps: bigint
  s1Bps: bigint
  edge: bigint
  bounty: bigint
}

const record = (value: unknown, what: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${what} is not a struct`)
  }
  return value as Record<string, unknown>
}

const int = (value: unknown, what: string): bigint => {
  if (typeof value === 'bigint') return value
  if (typeof value === 'number' && Number.isInteger(value)) return BigInt(value)
  throw new TypeError(`${what} is not an integer`)
}

const str = (value: unknown, what: string): string => {
  if (typeof value !== 'string') throw new TypeError(`${what} is not an address`)
  return value
}

function venueRef(value: unknown): VenueRef {
  if (!Array.isArray(value) || value.length !== 2) throw new TypeError('venue is not an enum')
  const [tag, address] = value as [unknown, unknown]
  if (tag === 'Soroswap') return { kind: 'soroswap', address: str(address, 'venue') }
  if (tag === 'AquariusCp') return { kind: 'aquarius', address: str(address, 'venue') }
  throw new TypeError(`unknown venue ${String(tag)}`)
}

export function decodeStatus(value: xdr.ScVal): VenueStatus[] {
  const list: unknown = scValToNative(value)
  if (!Array.isArray(list)) throw new TypeError('status is not a list')
  return list.map((entry: unknown) => {
    const s = record(entry, 'venue status')
    return {
      venue: venueRef(s.venue),
      fair: int(s.fair, 'fair'),
      spot: int(s.spot, 'spot'),
      deviationBps: int(s.deviation_bps, 'deviation_bps'),
      bandBps: int(s.band_bps, 'band_bps'),
      reserves: {
        coin: int(s.reserve_coin, 'reserve_coin'),
        quote: int(s.reserve_quote, 'reserve_quote'),
      },
    }
  })
}

export function decodeMandate(value: xdr.ScVal): MandateView {
  const m = record(scValToNative(value), 'mandate')
  return {
    treasury: str(m.treasury, 'treasury'),
    coin: str(m.coin, 'coin'),
    quote: str(m.quote, 'quote'),
    bandBps: Number(int(m.band_bps, 'band_bps')),
    terms: {
      maxTradeQuote: int(m.max_trade_quote, 'max_trade_quote'),
      dailyCapQuote: int(m.daily_cap_quote, 'daily_cap_quote'),
      keeperShareBps: int(m.keeper_share_bps, 'keeper_share_bps'),
      keeperCapQuote: int(m.keeper_cap_quote, 'keeper_cap_quote'),
    },
  }
}

export function decodeState(value: xdr.ScVal): MandateStateView {
  const s = record(scValToNative(value), 'state')
  if (typeof s.paused !== 'boolean') throw new TypeError('paused is not a bool')
  return { paused: s.paused, day: int(s.day, 'day'), spentQuote: int(s.spent_quote, 'spent_quote') }
}

export function decodeReceipt(value: xdr.ScVal): ReceiptView {
  const r = record(scValToNative(value), 'receipt')
  return {
    amountIn: int(r.amount_in, 'amount_in'),
    amountOut: int(r.amount_out, 'amount_out'),
    fair: int(r.fair, 'fair'),
    s0Bps: int(r.s0_bps, 's0_bps'),
    s1Bps: int(r.s1_bps, 's1_bps'),
    edge: int(r.edge, 'edge'),
    bounty: int(r.bounty, 'bounty'),
  }
}

export const decodeInt = (value: xdr.ScVal, what: string): bigint => int(scValToNative(value), what)

export const decodeText = (value: xdr.ScVal, what: string): string => {
  const native: unknown = scValToNative(value)
  if (typeof native !== 'string') throw new TypeError(`${what} is not text`)
  return native
}

const u32 = (value: number): xdr.ScVal => nativeToScVal(value, { type: 'u32' })
const i128 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: 'i128' })
const addr = (value: string): xdr.ScVal => new Address(value).toScVal()

export const call = (contract: string, method: string, args: xdr.ScVal[] = []): xdr.Operation =>
  Operation.invokeContractFunction({ contract, function: method, args })

export const statusOp = (keel: string, id: number): xdr.Operation => call(keel, 'status', [u32(id)])
export const mandateOp = (keel: string, id: number): xdr.Operation =>
  call(keel, 'mandate', [u32(id)])
export const stateOp = (keel: string, id: number): xdr.Operation => call(keel, 'state', [u32(id)])
export const balanceOp = (token: string, owner: string): xdr.Operation =>
  call(token, 'balance', [addr(owner)])
export const allowanceOp = (token: string, owner: string, spender: string): xdr.Operation =>
  call(token, 'allowance', [addr(owner), addr(spender)])
export const symbolOp = (token: string): xdr.Operation => call(token, 'symbol')
export const feeFractionOp = (pool: string): xdr.Operation => call(pool, 'get_fee_fraction')

// Side is a contracttype enum with explicit discriminants, so it travels as a u32
const SIDE_CODE: Readonly<Record<Side, number>> = { buy: 0, sell: 1 }

export interface RebalanceCall {
  keel: string
  keeper: string
  id: number
  venueIdx: number
  side: Side
  amountIn: bigint
  minOut: bigint
}

/** Arguments of `rebalance(keeper, id, venue_idx, side, amount_in, min_out)`. */
export const rebalanceArgs = (c: RebalanceCall): xdr.ScVal[] => [
  addr(c.keeper),
  u32(c.id),
  u32(c.venueIdx),
  u32(SIDE_CODE[c.side]),
  i128(c.amountIn),
  i128(c.minOut),
]

export const rebalanceOp = (c: RebalanceCall): xdr.Operation =>
  call(c.keel, 'rebalance', rebalanceArgs(c))
