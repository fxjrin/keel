import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk'
import { type Reader, read } from './rpc.js'
import { FEED_CONTRACTS, type Feed, SOROSWAP_FEE_BPS, type Venue } from './venues.js'

export interface VenueLayout {
  /** Token contracts in the order the pool reports reserves. */
  tokens: string[]
  feeBps: number
  protocolShareBps: number
}

const asAddress = (value: unknown): string => new Address(String(value)).toString()

const asBigints = (value: unknown, method: string): bigint[] => {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'bigint')) {
    throw new TypeError(`${method} did not return a list of integers`)
  }
  return value
}

/** Reads token order and fees; Aquarius reports the protocol share of its fee in bps of the fee. */
export async function readLayout(reader: Reader, venue: Venue): Promise<VenueLayout> {
  if (venue.kind === 'soroswap') {
    const [token0, token1] = await Promise.all([
      read(reader, venue.contract, 'token_0'),
      read(reader, venue.contract, 'token_1'),
    ])
    return {
      tokens: [asAddress(token0), asAddress(token1)],
      feeBps: SOROSWAP_FEE_BPS,
      protocolShareBps: 0,
    }
  }
  const [tokens, fee, protocolShare] = await Promise.all([
    read(reader, venue.contract, 'get_tokens'),
    read(reader, venue.contract, 'get_fee_fraction'),
    read(reader, venue.contract, 'get_protocol_fee_fraction'),
  ])
  if (!Array.isArray(tokens)) throw new TypeError('get_tokens did not return a list')
  return {
    tokens: tokens.map(asAddress),
    feeBps: Number(fee),
    protocolShareBps: Number(protocolShare),
  }
}

export async function readReserves(reader: Reader, venue: Venue): Promise<bigint[]> {
  return asBigints(await read(reader, venue.contract, 'get_reserves'), 'get_reserves')
}

/** Aquarius estimate_swap(in_idx, out_idx, in_amount): the output the pool would pay now. */
export async function estimateSwap(
  reader: Reader,
  venue: Venue,
  inIndex: number,
  outIndex: number,
  amount: bigint,
): Promise<bigint> {
  const out = await read(reader, venue.contract, 'estimate_swap', [
    nativeToScVal(inIndex, { type: 'u32' }),
    nativeToScVal(outIndex, { type: 'u32' }),
    nativeToScVal(amount, { type: 'u128' }),
  ])
  if (typeof out !== 'bigint') throw new TypeError('estimate_swap did not return an integer')
  return out
}

export interface OraclePrice {
  price: bigint
  /** Round time in seconds. */
  timestamp: number
}

export const reflectorAsset = (symbol: string): xdr.ScVal =>
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(symbol)])

export async function readLastPrice(
  reader: Reader,
  feed: Feed,
  symbol: string,
): Promise<OraclePrice | null> {
  const value = await read(reader, FEED_CONTRACTS[feed], 'lastprice', [reflectorAsset(symbol)])
  if (value === null || value === undefined) return null
  const { price, timestamp } = value as { price: bigint; timestamp: bigint }
  return { price, timestamp: Number(timestamp) }
}
