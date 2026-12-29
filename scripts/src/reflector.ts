import { scValToNative, xdr } from '@stellar/stellar-sdk'
import { read } from './net.js'

export interface OraclePrice {
  feed: string
  symbol: string
  price: bigint
  timestamp: number
}

export async function lastPrice(
  caller: string,
  feed: string,
  symbol: string,
): Promise<OraclePrice> {
  const value = await read(caller, feed, 'lastprice', [
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(symbol)]),
  ])
  const native = scValToNative(value) as { price: bigint; timestamp: bigint } | null | undefined
  if (!native) throw new Error(`Reflector ${feed} has no ${symbol} price right now`)
  return { feed, symbol, price: native.price, timestamp: Number(native.timestamp) }
}
