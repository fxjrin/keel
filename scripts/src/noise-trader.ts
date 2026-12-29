import { type Keypair, scValToNative } from '@stellar/stellar-sdk'
import { type Reserves, type Side, type Swap, deviationBps, tradeToSpot } from './cp.js'
import { type Demo, type VenueView, venueViews } from './demo.js'
import { isRecord } from './deployment.js'
import type { LaneId } from './lanes.js'
import { invoke, log, read } from './net.js'
import { addr, addrs, bytes, i128, u128, u64 } from './scval.js'
import { AQUARIUS_ROUTER, HORIZON_URL, SOROSWAP_ROUTER } from './testnet.js'

const LABEL = 'demo noise trader'
/** Rate limit: at most one noise trade per minute from the noise account. */
export const NOISE_MIN_INTERVAL_S = 60
export const MAX_NOISE_BPS = 500n
const DEADLINE_SECONDS = 600n

export const noiseLog = (message: string): void => log(`${LABEL}: ${message}`)

export interface NoiseTrade {
  lane: LaneId
  venueIdx: number
  venue: string
  side: Side
  amountIn: bigint
  amountOut: bigint
  fromBps: bigint
  toBps: bigint
  tx: string
  modelMatched: boolean
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function lastTransactionAt(account: string): Promise<number | undefined> {
  const url = `${HORIZON_URL}/accounts/${account}/transactions?order=desc&limit=1`
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Horizon answered HTTP ${response.status} for ${url}`)
  const body: unknown = await response.json()
  const embedded = isRecord(body) ? body._embedded : undefined
  const records = isRecord(embedded) ? embedded.records : undefined
  const first: unknown = Array.isArray(records) ? records[0] : undefined
  const createdAt = isRecord(first) ? first.created_at : undefined
  return typeof createdAt === 'string' ? Date.parse(createdAt) : undefined
}

/** Waits until the noise account's last transaction is at least the minimum interval old. */
export async function waitForNoiseSlot(account: string): Promise<void> {
  const last = await lastTransactionAt(account)
  if (last === undefined) return
  const waitMs = last + NOISE_MIN_INTERVAL_S * 1_000 - Date.now()
  if (waitMs <= 0) return
  noiseLog(`rate limit, next trade in ${Math.ceil(waitMs / 1_000)} s`)
  await sleep(waitMs)
}

async function balance(holder: string, token: string): Promise<bigint> {
  const value: unknown = scValToNative(await read(holder, token, 'balance', [addr(holder)]))
  if (typeof value !== 'bigint') throw new Error(`balance on ${token} is not an integer`)
  return value
}

async function execute(noise: Keypair, view: VenueView, coin: string, quote: string, trade: Swap) {
  const [tokenIn, tokenOut] = trade.side === 'sell' ? [coin, quote] : [quote, coin]
  const user = noise.publicKey()
  if (view.venue.kind === 'aquarius') {
    if (!view.venue.poolIndex)
      throw new Error(`Aquarius venue ${view.venue.address} has no pool index`)
    return invoke(noise, AQUARIUS_ROUTER, 'swap', [
      addr(user),
      addrs(view.venue.tokens),
      addr(tokenIn),
      addr(tokenOut),
      bytes(view.venue.poolIndex),
      u128(trade.amountIn),
      u128(trade.amountOut),
    ])
  }
  const deadline = BigInt(Math.floor(Date.now() / 1_000)) + DEADLINE_SECONDS
  return invoke(noise, SOROSWAP_ROUTER, 'swap_exact_tokens_for_tokens', [
    i128(trade.amountIn),
    i128(trade.amountOut),
    addrs([tokenIn, tokenOut]),
    addr(user),
    u64(deadline),
  ])
}

const sameReserves = (a: Reserves, b: Reserves): boolean => a.coin === b.coin && a.quote === b.quote

/**
 * Trades from the noise account into one venue so its spot lands on `target` (quote per coin,
 * scaled by 1e14), sized in closed form with the venue's exact fee rounding. The trade asks for
 * exactly the output the model predicts, so a pool that moved in between makes it revert.
 */
export async function moveVenue(
  demo: Demo,
  laneId: LaneId,
  venueIdx: number,
  target: bigint,
): Promise<NoiseTrade | undefined> {
  const noise = demo.keys.noise
  const lane = demo.lane(laneId)
  await waitForNoiseSlot(noise.publicKey())
  const view = (await venueViews(demo, laneId))[venueIdx]
  if (!view) throw new Error(`lane ${laneId} has no venue ${venueIdx}`)
  const fair = view.status.fair
  const trade = tradeToSpot(view.venue, view.status.reserves, target)
  if (!trade) {
    noiseLog(`venue ${venueIdx} already sits at the target`)
    return undefined
  }
  const tokenIn = trade.side === 'sell' ? lane.coin : lane.quote
  const held = await balance(noise.publicKey(), tokenIn)
  if (held < trade.amountIn) {
    throw new Error(`${LABEL} holds ${held} of ${tokenIn} but the trade needs ${trade.amountIn}`)
  }
  const fromBps = deviationBps(view.status.reserves, fair)
  const toBps = deviationBps(trade.after, fair)
  noiseLog(
    `${trade.side === 'sell' ? 'sells coin into' : 'buys coin from'} lane ${laneId} ` +
      `${view.venue.kind} ${view.venue.address}: ${trade.amountIn} in for ${trade.amountOut} out, ` +
      `${fromBps} -> ${toBps} bps from fair`,
  )
  const sent = await execute(noise, view, lane.coin, lane.quote, trade)
  const after = (await venueViews(demo, laneId))[venueIdx]?.status.reserves
  const modelMatched = after !== undefined && sameReserves(after, trade.after)
  noiseLog(`tx ${sent.hash}; reserves ${modelMatched ? 'match' : 'differ from'} the model`)
  if (!modelMatched && after) {
    noiseLog(`model ${trade.after.coin}/${trade.after.quote}, chain ${after.coin}/${after.quote}`)
  }
  return {
    lane: laneId,
    venueIdx,
    venue: view.venue.address,
    side: trade.side,
    amountIn: trade.amountIn,
    amountOut: trade.amountOut,
    fromBps,
    toBps,
    tx: sent.hash,
    modelMatched,
  }
}
