import { type Keypair, xdr } from '@stellar/stellar-sdk'
import { invoke } from './net.js'
import { addr, u128 } from './scval.js'
import { AQUARIUS_API, AQUARIUS_ROUTER } from './testnet.js'

export interface FoundPath {
  amount: bigint
  pools: readonly string[]
  tokens: readonly string[]
  chain: xdr.ScVal
}

type Endpoint = 'find-path' | 'find-path-strict-receive'

interface FindPathBody {
  success: true
  amount: number | string
  pools: string[]
  tokens: string[]
  swap_chain_xdr: string
}

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

function isFindPathBody(value: unknown): value is FindPathBody {
  if (typeof value !== 'object' || value === null) return false
  const body = value as Record<string, unknown>
  return (
    body.success === true &&
    (typeof body.amount === 'number' || typeof body.amount === 'string') &&
    isStringArray(body.pools) &&
    isStringArray(body.tokens) &&
    typeof body.swap_chain_xdr === 'string'
  )
}

async function findPath(
  endpoint: Endpoint,
  tokenIn: string,
  tokenOut: string,
  amount: bigint,
): Promise<FoundPath | undefined> {
  const response = await fetch(`${AQUARIUS_API}/${endpoint}/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token_in_address: tokenIn,
      token_out_address: tokenOut,
      amount: amount.toString(),
    }),
  })
  if (!response.ok) throw new Error(`Aquarius ${endpoint} answered HTTP ${response.status}`)
  const body: unknown = await response.json()
  if (!isFindPathBody(body)) return undefined
  return {
    amount: BigInt(body.amount),
    pools: body.pools,
    tokens: body.tokens,
    chain: xdr.ScVal.fromXDR(body.swap_chain_xdr, 'base64'),
  }
}

/** The input needed to receive exactly `amountOut`, or undefined when no path can pay it. */
export const quoteStrictReceive = (
  tokenIn: string,
  tokenOut: string,
  amountOut: bigint,
): Promise<FoundPath | undefined> =>
  findPath('find-path-strict-receive', tokenIn, tokenOut, amountOut)

/** The output that exactly `amountIn` buys, with the swap chain to execute it. */
export const quoteStrictSend = (
  tokenIn: string,
  tokenOut: string,
  amountIn: bigint,
): Promise<FoundPath | undefined> => findPath('find-path', tokenIn, tokenOut, amountIn)

export async function swapChained(
  user: Keypair,
  path: FoundPath,
  tokenIn: string,
  amountIn: bigint,
  minOut: bigint,
): Promise<string> {
  const sent = await invoke(user, AQUARIUS_ROUTER, 'swap_chained', [
    addr(user.publicKey()),
    path.chain,
    addr(tokenIn),
    u128(amountIn),
    u128(minOut),
  ])
  return sent.hash
}
