import { Asset } from '@stellar/stellar-sdk'
import { type AquariusPool, type TokenPair, deposit, poolReserves, sortTokens } from './aquarius.js'
import {
  PRICE_DECIMALS,
  SOROSWAP_FEE_BPS,
  UNIT,
  coinAtFair,
  fairPrice,
  formatUnits,
} from './math.js'
import { ensureAssetContract, log, server } from './net.js'
import { type OraclePrice, lastPrice } from './reflector.js'
import { addLiquidity, findPair, pairState } from './soroswap.js'
import { type Context, ensurePool, ensureUsdc, mintTo, units } from './steps.js'
import { LANE_B_AQUARIUS_FEE_BPS, REFLECTOR_CEX, REFLECTOR_FX, SAC, TBRL_CODE } from './testnet.js'

const USDC_PER_VENUE = 2_000n * UNIT
const TBRL_INVENTORY = { treasury: 100_000n * UNIT, noise: 50_000n * UNIT }

interface SeedPlan {
  ledger: number
  brl: OraclePrice
  usdc: OraclePrice
  fair: string
  usdcIn: bigint
  tbrlIn: bigint
}

export const tbrlAsset = (issuer: string): Asset => new Asset(TBRL_CODE, issuer)

async function seedPlan(caller: string): Promise<SeedPlan> {
  const [brl, usdc, { sequence }] = await Promise.all([
    lastPrice(caller, REFLECTOR_FX, 'BRL'),
    lastPrice(caller, REFLECTOR_CEX, 'USDC'),
    server.getLatestLedger(),
  ])
  const fair = fairPrice(brl.price, usdc.price)
  return {
    ledger: sequence,
    brl,
    usdc,
    fair: formatUnits(fair, PRICE_DECIMALS),
    usdcIn: USDC_PER_VENUE,
    tbrlIn: coinAtFair(USDC_PER_VENUE, fair),
  }
}

async function tbrlPair(ctx: Context, tbrl: string) {
  const pair = await findPair(ctx.caller, tbrl, SAC.usdc)
  return pair ? pairState(ctx.caller, pair) : undefined
}

/** Funds the deployer for every empty venue: USDC bought with XLM, tBRL minted by the issuer. */
async function fundLiquidity(ctx: Context, asset: Asset, plan: SeedPlan, venues: number) {
  const { deployer, treasury, noise, tbrlIssuer } = ctx.keys
  ctx.txs.record('laneB.usdcForLiquidity', await ensureUsdc(deployer, plan.usdcIn * BigInt(venues)))
  const minted = await mintTo(tbrlIssuer, asset, [
    { account: deployer.publicKey(), amount: plan.tbrlIn * BigInt(venues) },
    { account: treasury.publicKey(), amount: TBRL_INVENTORY.treasury },
    { account: noise.publicKey(), amount: TBRL_INVENTORY.noise },
  ])
  ctx.txs.record('laneB.tbrlMint', minted)
}

async function seedAquarius(
  ctx: Context,
  tokens: TokenPair,
  pool: AquariusPool,
  plan: SeedPlan,
  tbrl: string,
) {
  const amounts =
    tokens[0] === tbrl
      ? ([plan.tbrlIn, plan.usdcIn] as const)
      : ([plan.usdcIn, plan.tbrlIn] as const)
  log(`seeding Lane B Aquarius pool with ${units(plan.tbrlIn)} tBRL and ${units(plan.usdcIn)} USDC`)
  ctx.txs.record(
    'laneB.aquarius.seed',
    await deposit(ctx.keys.deployer, tokens, pool.index, amounts),
  )
}

async function seedSoroswap(ctx: Context, plan: SeedPlan, tbrl: string) {
  log(`seeding Lane B Soroswap pair with ${units(plan.tbrlIn)} tBRL and ${units(plan.usdcIn)} USDC`)
  const hash = await addLiquidity(ctx.keys.deployer, tbrl, SAC.usdc, plan.tbrlIn, plan.usdcIn)
  ctx.txs.record('laneB.soroswap.seed', hash)
}

export async function setupLaneB(ctx: Context): Promise<Record<string, unknown>> {
  const asset = tbrlAsset(ctx.keys.tbrlIssuer.publicKey())
  const sac = await ensureAssetContract(ctx.keys.deployer, asset)
  ctx.txs.record('laneB.tbrlAssetContract', sac.hash)
  const tbrl = sac.contract
  const tokens = sortTokens(tbrl, SAC.usdc)
  const pool = await ensurePool(ctx, tokens, LANE_B_AQUARIUS_FEE_BPS, 'laneB.aquarius')
  const [poolBefore, pairBefore] = await Promise.all([
    poolReserves(ctx.caller, tokens, pool.index),
    tbrlPair(ctx, tbrl),
  ])
  const aquariusEmpty = poolBefore[0] === 0n || poolBefore[1] === 0n
  const soroswapEmpty = !pairBefore || pairBefore.reserve0 === 0n || pairBefore.reserve1 === 0n
  const plan = await seedPlan(ctx.caller)
  await fundLiquidity(ctx, asset, plan, Number(aquariusEmpty) + Number(soroswapEmpty))
  if (aquariusEmpty) await seedAquarius(ctx, tokens, pool, plan, tbrl)
  if (soroswapEmpty) await seedSoroswap(ctx, plan, tbrl)
  const previous = ctx.previous.laneB
  const [poolAfter, pairAfter] = await Promise.all([
    poolReserves(ctx.caller, tokens, pool.index),
    tbrlPair(ctx, tbrl),
  ])
  return {
    label: 'tBRL (labeled demo asset) / Circle USDC',
    coin: tbrl,
    quote: SAC.usdc,
    fair: {
      fx: { feed: REFLECTOR_FX, symbol: 'BRL' },
      quote: { feed: REFLECTOR_CEX, symbol: 'USDC' },
    },
    aquarius: {
      ...pool,
      tokens,
      reserves: poolAfter,
      seed: aquariusEmpty ? plan : (previous?.aquarius?.seed ?? null),
    },
    soroswap: {
      ...pairAfter,
      feeBps: Number(SOROSWAP_FEE_BPS),
      seed: soroswapEmpty ? plan : (previous?.soroswap?.seed ?? null),
    },
  }
}
