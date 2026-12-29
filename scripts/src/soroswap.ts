import { Address, type Keypair, scValToNative, type xdr } from '@stellar/stellar-sdk'
import { BPS } from './math.js'
import { invoke, read } from './net.js'
import { addr, addrs, i128, u64 } from './scval.js'
import { SOROSWAP_FACTORY, SOROSWAP_ROUTER } from './testnet.js'

export interface PairState {
  pair: string
  token0: string
  token1: string
  reserve0: bigint
  reserve1: bigint
}

const DEADLINE_SECONDS = 600n
const SWAP_PADDING_BPS = 100n

const deadline = (): xdr.ScVal => u64(BigInt(Math.floor(Date.now() / 1000)) + DEADLINE_SECONDS)

export async function findPair(
  caller: string,
  tokenA: string,
  tokenB: string,
): Promise<string | undefined> {
  const args = [addr(tokenA), addr(tokenB)]
  const exists = scValToNative(await read(caller, SOROSWAP_FACTORY, 'pair_exists', args))
  if (exists !== true) return undefined
  return Address.fromScVal(await read(caller, SOROSWAP_FACTORY, 'get_pair', args)).toString()
}

export async function pairState(caller: string, pair: string): Promise<PairState> {
  const [token0, token1, reserves] = await Promise.all([
    read(caller, pair, 'token_0'),
    read(caller, pair, 'token_1'),
    read(caller, pair, 'get_reserves'),
  ])
  const [reserve0, reserve1] = scValToNative(reserves) as [bigint, bigint]
  return {
    pair,
    token0: Address.fromScVal(token0).toString(),
    token1: Address.fromScVal(token1).toString(),
    reserve0,
    reserve1,
  }
}

/**
 * Buys at least `amountOut` of the last token on `route` with an exact input padded 1% over the
 * quote. An exact input keeps the signed transfer amount fixed while other trades move the pool.
 */
export async function swapForAtLeast(
  account: Keypair,
  route: readonly string[],
  amountOut: bigint,
): Promise<string> {
  const quote = scValToNative(
    await read(account.publicKey(), SOROSWAP_ROUTER, 'router_get_amounts_in', [
      i128(amountOut),
      addrs(route),
    ]),
  ) as bigint[]
  const amountIn = quote[0]
  if (amountIn === undefined) throw new Error(`no Soroswap quote for ${route.join(' -> ')}`)
  const sent = await invoke(account, SOROSWAP_ROUTER, 'swap_exact_tokens_for_tokens', [
    i128((amountIn * (BPS + SWAP_PADDING_BPS)) / BPS),
    i128(amountOut),
    addrs(route),
    addr(account.publicKey()),
    deadline(),
  ])
  return sent.hash
}

/** Adds liquidity at exactly the given amounts; the router creates the pair when it is missing. */
export async function addLiquidity(
  account: Keypair,
  tokenA: string,
  tokenB: string,
  amountA: bigint,
  amountB: bigint,
): Promise<string> {
  const sent = await invoke(account, SOROSWAP_ROUTER, 'add_liquidity', [
    addr(tokenA),
    addr(tokenB),
    i128(amountA),
    i128(amountB),
    i128(amountA),
    i128(amountB),
    addr(account.publicKey()),
    deadline(),
  ])
  return sent.hash
}
