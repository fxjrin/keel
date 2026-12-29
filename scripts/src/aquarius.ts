import { Address, type Keypair, StrKey, scValToNative } from '@stellar/stellar-sdk'
import { BPS } from './math.js'
import { invoke, read } from './net.js'
import { addr, addrs, bytes, u128, u128s, u32 } from './scval.js'
import { AQUARIUS_ROUTER } from './testnet.js'

export type TokenPair = readonly [string, string]

const BUY_PADDING = 105n

export interface AquariusPool {
  address: string
  index: string
  feeBps: number
}

export interface PoolPayment {
  token: string
  amount: bigint
}

/** Orders two contract addresses the way Soroban compares them, which the router requires. */
export function sortTokens(a: string, b: string): TokenPair {
  return Buffer.compare(StrKey.decodeContract(a), StrKey.decodeContract(b)) < 0 ? [a, b] : [b, a]
}

export async function poolPayment(caller: string): Promise<PoolPayment> {
  const [token, amount] = await Promise.all([
    read(caller, AQUARIUS_ROUTER, 'get_init_pool_payment_token'),
    read(caller, AQUARIUS_ROUTER, 'get_standard_pool_payment_amount'),
  ])
  return { token: Address.fromScVal(token).toString(), amount: scValToNative(amount) as bigint }
}

/** The constant-product pool for these tokens at this fee, if the router knows one. */
export async function findStandardPool(
  caller: string,
  tokens: TokenPair,
  feeBps: number,
): Promise<AquariusPool | undefined> {
  const pools = await read(caller, AQUARIUS_ROUTER, 'get_pools', [addrs(tokens)])
  const entries = (pools.type === 'scvMap' ? (pools.map ?? []) : []).map((entry) => ({
    index: Buffer.from(scValToNative(entry.key) as Uint8Array).toString('hex'),
    address: Address.fromScVal(entry.val).toString(),
  }))
  const infos = await Promise.all(
    entries.map(async (entry) => {
      const info = await read(caller, AQUARIUS_ROUTER, 'get_info', [
        addrs(tokens),
        bytes(entry.index),
      ])
      return scValToNative(info) as { fee?: unknown; pool_type?: unknown }
    }),
  )
  const match = entries.find(
    (_, i) => infos[i]?.pool_type === 'constant_product' && Number(infos[i]?.fee) === feeBps,
  )
  return match ? { ...match, feeBps } : undefined
}

export async function createStandardPool(
  user: Keypair,
  tokens: TokenPair,
  feeBps: number,
): Promise<{ pool: AquariusPool; hash: string }> {
  const sent = await invoke(user, AQUARIUS_ROUTER, 'init_standard_pool', [
    addr(user.publicKey()),
    addrs(tokens),
    u32(feeBps),
  ])
  if (!sent.returnValue) throw new Error(`init_standard_pool returned nothing in ${sent.hash}`)
  const [index, address] = scValToNative(sent.returnValue) as [Uint8Array, string]
  const pool = { index: Buffer.from(index).toString('hex'), address, feeBps }
  return { pool, hash: sent.hash }
}

/** Reserves in the order of `tokens`. */
export async function poolReserves(
  caller: string,
  tokens: TokenPair,
  index: string,
): Promise<readonly [bigint, bigint]> {
  const value = await read(caller, AQUARIUS_ROUTER, 'get_reserves', [addrs(tokens), bytes(index)])
  const [first = 0n, second = 0n] = scValToNative(value) as bigint[]
  return [first, second]
}

/** Deposits `amounts` in the order of `tokens`; the first deposit sets the pool price. */
export async function deposit(
  user: Keypair,
  tokens: TokenPair,
  index: string,
  amounts: readonly [bigint, bigint],
): Promise<string> {
  const sent = await invoke(user, AQUARIUS_ROUTER, 'deposit', [
    addr(user.publicKey()),
    addrs(tokens),
    bytes(index),
    u128s(amounts),
    u128(0n),
  ])
  return sent.hash
}

/**
 * Buys at least `amountOut` of `tokenOut` from one constant-product pool, paying an exact input
 * sized from the reserves and padded by 5%.
 */
export async function buyAtLeast(
  user: Keypair,
  pool: AquariusPool & { tokens: TokenPair },
  tokenIn: string,
  amountOut: bigint,
): Promise<string> {
  const [reserve0, reserve1] = await poolReserves(user.publicKey(), pool.tokens, pool.index)
  const [reserveIn, reserveOut] =
    pool.tokens[0] === tokenIn ? [reserve0, reserve1] : [reserve1, reserve0]
  if (reserveOut <= amountOut) throw new Error(`pool ${pool.address} cannot pay ${amountOut}`)
  const beforeFee = (reserveIn * amountOut) / (reserveOut - amountOut) + 1n
  const amountIn = (beforeFee * BPS * BUY_PADDING) / ((BPS - BigInt(pool.feeBps)) * 100n)
  const tokenOut = pool.tokens[0] === tokenIn ? pool.tokens[1] : pool.tokens[0]
  const sent = await invoke(user, AQUARIUS_ROUTER, 'swap', [
    addr(user.publicKey()),
    addrs(pool.tokens),
    addr(tokenIn),
    addr(tokenOut),
    bytes(pool.index),
    u128(amountIn),
    u128(amountOut),
  ])
  return sent.hash
}
