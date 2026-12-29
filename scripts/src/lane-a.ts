import { type AquariusPool, type TokenPair, deposit, poolReserves, sortTokens } from './aquarius.js'
import {
  BPS,
  PRICE_DECIMALS,
  SOROSWAP_FEE_BPS,
  UNIT,
  deviationBps,
  fairPrice,
  formatUnits,
  quoteAtFair,
  sellToTarget,
  spotPrice,
} from './math.js'
import { FaucetShortError, dispenseEurc } from './faucet.js'
import { log, server, trustlineBalance } from './net.js'
import { type OraclePrice, lastPrice } from './reflector.js'
import { findPair, pairState } from './soroswap.js'
import { type Context, ensurePool, ensureUsdc, units } from './steps.js'
import {
  BAND_BPS,
  CIRCLE_EURC,
  LANE_A_AQUARIUS_FEE_BPS,
  REFLECTOR_CEX,
  REFLECTOR_FX,
  SAC,
} from './testnet.js'

// Testnet holds only a few swappable Circle EURC, so Lane A runs at micro size; Keel works in bps.
const LANE_A_SEED_EURC = 2n * UNIT
const NOISE_EURC = 1n * UNIT
const TREASURY_EURC = 1n * UNIT

interface FairSnapshot {
  eur: OraclePrice
  usdc: OraclePrice
  eurc: OraclePrice
  fair: bigint
  cross: bigint
}

const price = (value: bigint): string => formatUnits(value, PRICE_DECIMALS)

async function fairSnapshot(caller: string): Promise<FairSnapshot> {
  const [eur, usdc, eurc] = await Promise.all([
    lastPrice(caller, REFLECTOR_FX, 'EUR'),
    lastPrice(caller, REFLECTOR_CEX, 'USDC'),
    lastPrice(caller, REFLECTOR_CEX, 'EURC'),
  ])
  return {
    eur,
    usdc,
    eurc,
    fair: fairPrice(eur.price, usdc.price),
    cross: fairPrice(eurc.price, usdc.price),
  }
}

const inTokenOrder = (tokens: TokenPair, usdc: bigint, eurc: bigint): readonly [bigint, bigint] =>
  tokens[0] === SAC.usdc ? [usdc, eurc] : [eurc, usdc]

type FundedRole = 'deployer' | 'noise' | 'treasury'

interface EurcTarget {
  role: FundedRole
  amount: bigint
}

interface EurcFunding {
  role: FundedRole
  account: string
  target: bigint
  balance: bigint
  shortfall: bigint
}

/**
 * Fills each account up to its EURC target from the faucet, in priority order. It stops at the
 * first target the faucet cannot cover, so a partial faucet balance goes to the pool seed first.
 */
async function fundFromFaucet(
  ctx: Context,
  targets: readonly EurcTarget[],
  avoid: readonly string[],
): Promise<EurcFunding[]> {
  let funding: EurcFunding[] = []
  let faucetShort = false
  for (const { role, amount } of targets) {
    const account = ctx.keys[role].publicKey()
    const before = (await trustlineBalance(account, CIRCLE_EURC)) ?? 0n
    const missing = amount > before ? amount - before : 0n
    if (missing > 0n && !faucetShort) {
      try {
        const result = await dispenseEurc(ctx.keys.eurcFaucet, account, missing, avoid)
        ctx.txs.record(`laneA.faucet.${role}.topUp`, result.topUp)
        ctx.txs.record(`laneA.faucet.${role}`, result.send)
      } catch (error) {
        if (!(error instanceof FaucetShortError)) throw error
        log(error.message)
        faucetShort = true
      }
    }
    const balance = (await trustlineBalance(account, CIRCLE_EURC)) ?? 0n
    const shortfall = amount > balance ? amount - balance : 0n
    funding = [...funding, { role, account, target: amount, balance, shortfall }]
  }
  return funding
}

async function seedPool(
  ctx: Context,
  tokens: TokenPair,
  pool: AquariusPool,
  snap: FairSnapshot,
  reserves: readonly [bigint, bigint],
) {
  if (reserves[0] > 0n || reserves[1] > 0n) {
    return { status: 'seeded', reserves, seed: ctx.previous.laneA?.aquarius?.seed ?? null }
  }
  const eurcIn = LANE_A_SEED_EURC
  const usdcIn = quoteAtFair(eurcIn, snap.fair)
  const deployerEurc = (await trustlineBalance(ctx.keys.deployer.publicKey(), CIRCLE_EURC)) ?? 0n
  if (deployerEurc < eurcIn) {
    log(`Lane A pool waits for ${units(eurcIn)} EURC on the deployer`)
    return {
      status: 'waiting-for-eurc',
      reserves,
      seed: null,
      eurcNeeded: eurcIn,
      usdcNeeded: usdcIn,
    }
  }
  ctx.txs.record('laneA.usdcForLiquidity', await ensureUsdc(ctx.keys.deployer, usdcIn))
  log(`seeding Lane A Aquarius pool with ${units(eurcIn)} EURC and ${units(usdcIn)} USDC`)
  const hash = await deposit(
    ctx.keys.deployer,
    tokens,
    pool.index,
    inTokenOrder(tokens, usdcIn, eurcIn),
  )
  ctx.txs.record('laneA.aquarius.seed', hash)
  const { sequence } = await server.getLatestLedger()
  const seed = {
    ledger: sequence,
    eurcIn,
    usdcIn,
    fair: price(snap.fair),
    eur: snap.eur,
    usdc: snap.usdc,
  }
  return { status: 'seeded', reserves: await poolReserves(ctx.caller, tokens, pool.index), seed }
}

/** Reads the public Circle pair and sizes the EURC sale that brings it back to fair. */
async function publicPairRepair(caller: string, snap: FairSnapshot) {
  const pair = await findPair(caller, SAC.usdc, SAC.eurc)
  if (!pair) throw new Error('the public Soroswap Circle USDC/EURC pair is missing')
  const state = await pairState(caller, pair)
  const [reserveEurc, reserveUsdc] =
    state.token0 === SAC.eurc ? [state.reserve0, state.reserve1] : [state.reserve1, state.reserve0]
  const spot = spotPrice(reserveEurc, reserveUsdc)
  const toFair = sellToTarget(reserveEurc, reserveUsdc, snap.fair)
  const toBand = sellToTarget(reserveEurc, reserveUsdc, (snap.fair * (BPS + BAND_BPS)) / BPS)
  const { sequence } = await server.getLatestLedger()
  return {
    pair,
    feeBps: Number(SOROSWAP_FEE_BPS),
    token0: state.token0,
    token1: state.token1,
    reserves: { usdc: reserveUsdc, eurc: reserveEurc },
    spot: price(spot),
    deviationBps: deviationBps(spot, snap.fair),
    repair: {
      readAtLedger: sequence,
      fair: price(snap.fair),
      side: spot > snap.fair ? 'sell EURC into the pair' : 'buy EURC from the pair',
      toFair: { eurcIn: toFair.amountIn, usdcOut: toFair.amountOut },
      toBandEdge: { bandBps: Number(BAND_BPS), eurcIn: toBand.amountIn, usdcOut: toBand.amountOut },
    },
  }
}

export async function setupLaneA(ctx: Context): Promise<Record<string, unknown>> {
  const snap = await fairSnapshot(ctx.caller)
  const tokens = sortTokens(SAC.usdc, SAC.eurc)
  const pool = await ensurePool(ctx, tokens, LANE_A_AQUARIUS_FEE_BPS, 'laneA.aquarius')
  const soroswap = await publicPairRepair(ctx.caller, snap)
  log(
    `public pair ${soroswap.pair}: ${soroswap.deviationBps} bps off fair; ` +
      `${units(soroswap.repair.toFair.eurcIn)} EURC repairs it`,
  )
  const reserves = await poolReserves(ctx.caller, tokens, pool.index)
  const poolEmpty = reserves[0] === 0n && reserves[1] === 0n
  const funding = await fundFromFaucet(
    ctx,
    [
      { role: 'deployer', amount: poolEmpty ? LANE_A_SEED_EURC : 0n },
      { role: 'noise', amount: NOISE_EURC },
      { role: 'treasury', amount: TREASURY_EURC },
    ],
    [pool.address],
  )
  const seeded = await seedPool(ctx, tokens, pool, snap, reserves)
  const faucet = ctx.keys.eurcFaucet.publicKey()
  const faucetBalance = (await trustlineBalance(faucet, CIRCLE_EURC)) ?? 0n
  const shortfall = funding.reduce((sum, f) => sum + f.shortfall, 0n)
  return {
    label: 'Circle EURC / Circle USDC',
    coin: SAC.eurc,
    quote: SAC.usdc,
    fair: {
      fx: { feed: REFLECTOR_FX, symbol: 'EUR' },
      quote: { feed: REFLECTOR_CEX, symbol: 'USDC' },
      cross: { feed: REFLECTOR_CEX, symbol: 'EURC' },
      atSetup: {
        fair: price(snap.fair),
        cross: price(snap.cross),
        eur: snap.eur,
        usdc: snap.usdc,
        eurc: snap.eurc,
      },
      crossGapBps: deviationBps(snap.cross, snap.fair),
    },
    aquarius: { ...pool, tokens, ...seeded },
    soroswap,
    eurcFunding: {
      faucet,
      faucetBalance,
      faucetNeeds: shortfall > faucetBalance ? shortfall - faucetBalance : 0n,
      targets: funding,
    },
  }
}
