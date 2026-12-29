import { scValToNative, xdr } from '@stellar/stellar-sdk'
import type { Reserves, Side } from './cp.js'
import { type JsonRecord, isRecord } from './deployment.js'
import { contractDataKey, read } from './net.js'
import { addr, i128, optionU32, struct, sym, u32, u64, variant } from './scval.js'

/** Keel's contract errors, from `contracts/keel/src/error.rs`. */
export const KEEL_ERRORS: Readonly<Record<number, string>> = {
  1201: 'NotFound',
  1202: 'InvalidMandate',
  1203: 'InvalidVenue',
  1204: 'Paused',
  1205: 'UnknownVenue',
  1206: 'InvalidAmount',
  1207: 'PriceUnavailable',
  1208: 'StaleOracle',
  1209: 'QuoteDepeg',
  1210: 'SourceGap',
  1211: 'EmptyVenue',
  1212: 'InsideBand',
  1213: 'WrongSide',
  1214: 'TradeCapExceeded',
  1215: 'DailyCapExceeded',
  1216: 'ShortOutput',
  1217: 'Overshoot',
  1218: 'ExecutionOutsideBand',
  1219: 'Overflow',
  1220: 'InputNotSpent',
}

export const errorName = (code: number): string => KEEL_ERRORS[code] ?? `contract error #${code}`

/** The contract error code inside a host error message such as `Error(Contract, #1213)`. */
export function contractErrorCode(message: string): number | undefined {
  const match = /Error\(Contract, #(\d+)\)/.exec(message)
  return match?.[1] === undefined ? undefined : Number(match[1])
}

export interface FeedRef {
  oracle: string
  symbol: string
}

export type VenueKindName = 'aquarius' | 'soroswap'

export interface VenueRef {
  kind: VenueKindName
  address: string
}

export interface Mandate {
  treasury: string
  coin: string
  quote: string
  fxFeed: FeedRef
  quoteFeed: FeedRef
  crossFeed: FeedRef | undefined
  maxAgeS: bigint
  maxSourceGapBps: number
  quoteDepegBps: number | undefined
  bandBps: number
  weekendBandBps: number
  maxTradeQuote: bigint
  dailyCapQuote: bigint
  keeperShareBps: number
  keeperCapQuote: bigint
  venues: readonly VenueRef[]
}

const feedScVal = (feed: FeedRef): xdr.ScVal =>
  struct({ oracle: addr(feed.oracle), symbol: sym(feed.symbol) })

const venueScVal = (venue: VenueRef): xdr.ScVal =>
  variant(venue.kind === 'aquarius' ? 'AquariusCp' : 'Soroswap', addr(venue.address))

export function mandateScVal(mandate: Mandate): xdr.ScVal {
  return struct({
    treasury: addr(mandate.treasury),
    coin: addr(mandate.coin),
    quote: addr(mandate.quote),
    fx_feed: feedScVal(mandate.fxFeed),
    quote_feed: feedScVal(mandate.quoteFeed),
    cross_feed: mandate.crossFeed ? variant('On', feedScVal(mandate.crossFeed)) : variant('Off'),
    max_age_s: u64(mandate.maxAgeS),
    max_source_gap_bps: u32(mandate.maxSourceGapBps),
    quote_depeg_bps: optionU32(mandate.quoteDepegBps),
    band_bps: u32(mandate.bandBps),
    weekend_band_bps: u32(mandate.weekendBandBps),
    max_trade_quote: i128(mandate.maxTradeQuote),
    daily_cap_quote: i128(mandate.dailyCapQuote),
    keeper_share_bps: u32(mandate.keeperShareBps),
    keeper_cap_quote: i128(mandate.keeperCapQuote),
    venues: xdr.ScVal.scvVec(mandate.venues.map(venueScVal)),
  })
}

export const sideScVal = (side: Side): xdr.ScVal => u32(side === 'buy' ? 0 : 1)

export interface RebalanceCall {
  keeper: string
  id: number
  venueIdx: number
  side: Side
  amountIn: bigint
  minOut: bigint
}

export const rebalanceArgs = (call: RebalanceCall): xdr.ScVal[] => [
  addr(call.keeper),
  u32(call.id),
  u32(call.venueIdx),
  sideScVal(call.side),
  i128(call.amountIn),
  i128(call.minOut),
]

export const mandateKey = (contract: string, id: number): xdr.LedgerKey =>
  contractDataKey(contract, variant('Mandate', u32(id)))

export const stateKey = (contract: string, id: number): xdr.LedgerKey =>
  contractDataKey(contract, variant('State', u32(id)))

export interface VenueStatus {
  venue: VenueRef
  fair: bigint
  spot: bigint
  deviationBps: bigint
  bandBps: number
  reserves: Reserves
}

export interface MandateState {
  paused: boolean
  day: bigint
  spentQuote: bigint
}

export interface Receipt {
  amountIn: bigint
  amountOut: bigint
  fair: bigint
  s0Bps: bigint
  s1Bps: bigint
  edge: bigint
  bounty: bigint
}

function field<T>(record: JsonRecord, name: string, check: (v: unknown) => v is T): T {
  const value = record[name]
  if (!check(value)) throw new Error(`keel returned an unexpected ${name}: ${String(value)}`)
  return value
}

const isBigint = (v: unknown): v is bigint => typeof v === 'bigint'
const isNumber = (v: unknown): v is number => typeof v === 'number'
const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean'

function parseVenue(value: unknown): VenueRef {
  if (!Array.isArray(value) || typeof value[1] !== 'string') {
    throw new Error(`keel returned an unexpected venue: ${String(value)}`)
  }
  if (value[0] === 'AquariusCp') return { kind: 'aquarius', address: value[1] }
  if (value[0] === 'Soroswap') return { kind: 'soroswap', address: value[1] }
  throw new Error(`keel returned an unknown venue kind ${String(value[0])}`)
}

export function parseStatus(value: unknown): VenueStatus {
  if (!isRecord(value)) throw new Error('keel status entry is not a struct')
  return {
    venue: parseVenue(value.venue),
    fair: field(value, 'fair', isBigint),
    spot: field(value, 'spot', isBigint),
    deviationBps: field(value, 'deviation_bps', isBigint),
    bandBps: field(value, 'band_bps', isNumber),
    reserves: {
      coin: field(value, 'reserve_coin', isBigint),
      quote: field(value, 'reserve_quote', isBigint),
    },
  }
}

export async function readStatus(
  caller: string,
  contract: string,
  id: number,
): Promise<VenueStatus[]> {
  const value: unknown = scValToNative(await read(caller, contract, 'status', [u32(id)]))
  if (!Array.isArray(value)) throw new Error('keel status is not a list')
  return value.map(parseStatus)
}

export async function readState(
  caller: string,
  contract: string,
  id: number,
): Promise<MandateState> {
  const value: unknown = scValToNative(await read(caller, contract, 'state', [u32(id)]))
  if (!isRecord(value)) throw new Error('keel state is not a struct')
  return {
    paused: field(value, 'paused', isBoolean),
    day: field(value, 'day', isBigint),
    spentQuote: field(value, 'spent_quote', isBigint),
  }
}

/** The stored mandate as raw XDR, for an exact comparison with the one a script would write. */
export async function readMandateXdr(
  caller: string,
  contract: string,
  id: number,
): Promise<string | undefined> {
  try {
    return (await read(caller, contract, 'mandate', [u32(id)])).toXDR('base64')
  } catch (error) {
    if (error instanceof Error && contractErrorCode(error.message) === 1201) return undefined
    throw error
  }
}

export function parseReceipt(value: xdr.ScVal): Receipt {
  const native: unknown = scValToNative(value)
  if (!isRecord(native)) throw new Error('keel receipt is not a struct')
  return {
    amountIn: field(native, 'amount_in', isBigint),
    amountOut: field(native, 'amount_out', isBigint),
    fair: field(native, 'fair', isBigint),
    s0Bps: field(native, 's0_bps', isBigint),
    s1Bps: field(native, 's1_bps', isBigint),
    edge: field(native, 'edge', isBigint),
    bounty: field(native, 'bounty', isBigint),
  }
}

export interface MandateCaps {
  maxTradeQuote: bigint
  dailyCapQuote: bigint
  keeperShareBps: number
  keeperCapQuote: bigint
}

export async function readMandateCaps(
  caller: string,
  contract: string,
  id: number,
): Promise<MandateCaps> {
  const value: unknown = scValToNative(await read(caller, contract, 'mandate', [u32(id)]))
  if (!isRecord(value)) throw new Error('keel mandate is not a struct')
  return {
    maxTradeQuote: field(value, 'max_trade_quote', isBigint),
    dailyCapQuote: field(value, 'daily_cap_quote', isBigint),
    keeperShareBps: field(value, 'keeper_share_bps', isNumber),
    keeperCapQuote: field(value, 'keeper_cap_quote', isBigint),
  }
}
