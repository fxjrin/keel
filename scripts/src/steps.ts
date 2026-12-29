import { type Asset, type Keypair, Operation } from '@stellar/stellar-sdk'
import {
  type AquariusPool,
  type PoolPayment,
  type TokenPair,
  buyAtLeast,
  createStandardPool,
  findStandardPool,
  sortTokens,
} from './aquarius.js'
import type { Keys } from './accounts.js'
import type { PreviousDeployment, TxLog } from './deployment.js'
import { UNIT, formatUnits, TOKEN_DECIMALS } from './math.js'
import { log, send, trustlineBalance } from './net.js'
import { swapForAtLeast } from './soroswap.js'
import { CIRCLE_USDC, SAC } from './testnet.js'

export interface Context {
  keys: Keys
  caller: string
  payment: PoolPayment & { asset: Asset }
  previous: PreviousDeployment
  txs: TxLog
}

const AQUA_PURCHASE = 4n * UNIT
const XLM_AQUA_POOL_FEE_BPS = 30

export const units = (value: bigint): string => formatUnits(value, TOKEN_DECIMALS)

/** Adds the missing trustlines in one transaction. */
export async function ensureTrustlines(
  account: Keypair,
  assets: readonly Asset[],
): Promise<string | undefined> {
  const balances = await Promise.all(assets.map((a) => trustlineBalance(account.publicKey(), a)))
  const missing = assets.filter((_, i) => balances[i] === undefined)
  if (missing.length === 0) return undefined
  const sent = await send(
    account,
    missing.map((asset) => Operation.changeTrust({ asset })),
  )
  return sent.hash
}

/** Tops the account up to `target` Circle USDC by buying it with XLM on Soroswap. */
export async function ensureUsdc(account: Keypair, target: bigint): Promise<string | undefined> {
  const balance = (await trustlineBalance(account.publicKey(), CIRCLE_USDC)) ?? 0n
  if (balance >= target) return undefined
  log(`buying ${units(target - balance)} USDC with XLM for ${account.publicKey()}`)
  return swapForAtLeast(account, [SAC.xlm, SAC.usdc], target - balance)
}

/** Mints the shortfall of each target balance from the issuer in one transaction. */
export async function mintTo(
  issuer: Keypair,
  asset: Asset,
  targets: readonly { account: string; amount: bigint }[],
): Promise<string | undefined> {
  const balances = await Promise.all(targets.map((t) => trustlineBalance(t.account, asset)))
  const payments = targets
    .map((t, i) => ({ account: t.account, amount: t.amount - (balances[i] ?? 0n) }))
    .filter((p) => p.amount > 0n)
  if (payments.length === 0) return undefined
  const sent = await send(
    issuer,
    payments.map((p) =>
      Operation.payment({ destination: p.account, asset, amount: units(p.amount) }),
    ),
  )
  return sent.hash
}

async function ensureAqua(ctx: Context): Promise<void> {
  const deployer = ctx.keys.deployer
  const balance = (await trustlineBalance(deployer.publicKey(), ctx.payment.asset)) ?? 0n
  if (balance >= ctx.payment.amount) return
  const tokens = sortTokens(SAC.xlm, ctx.payment.token)
  const pool = await findStandardPool(ctx.caller, tokens, XLM_AQUA_POOL_FEE_BPS)
  if (!pool) throw new Error('no XLM/AQUA constant-product pool on the Aquarius router')
  log(`buying ${units(AQUA_PURCHASE)} AQUA with XLM on Aquarius pool ${pool.address}`)
  const hash = await buyAtLeast(deployer, { ...pool, tokens }, SAC.xlm, AQUA_PURCHASE)
  ctx.txs.record('aquarius.buyAqua', hash)
}

/** Finds the constant-product pool at this fee, or pays the router fee and creates it. */
export async function ensurePool(
  ctx: Context,
  tokens: TokenPair,
  feeBps: number,
  label: string,
): Promise<AquariusPool> {
  const existing = await findStandardPool(ctx.caller, tokens, feeBps)
  if (existing) return existing
  await ensureAqua(ctx)
  log(`creating Aquarius pool ${label} at ${feeBps / 100}%`)
  const { pool, hash } = await createStandardPool(ctx.keys.deployer, tokens, feeBps)
  ctx.txs.record(`${label}.create`, hash)
  return pool
}
