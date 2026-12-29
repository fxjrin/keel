import { Asset, Operation, xdr } from '@stellar/stellar-sdk'
import {
  KEEL_ERRORS,
  type Limit,
  PRICE_SCALE,
  type Side,
  type TradePlan,
  type VenueModel,
  mulDivFloor,
  spentToday,
} from '@keel/core'
import {
  type MandateStateView,
  type MandateView,
  type ReceiptView,
  type Signer,
  SimulationError,
  type Submitted,
  type VenueStatus,
  allowanceOp,
  balanceOp,
  call,
  decide,
  decodeInt,
  decodeMandate,
  decodeReceipt,
  decodeState,
  decodeStatus,
  fairFromStatus,
  feeFractionOp,
  mandateOp,
  prepare,
  read,
  rebalanceOp,
  send,
  sendClassic,
  stateOp,
  statusOp,
  triage,
  venueModel,
} from '@keel/keeper/browser'
import { type PoolQuote, quoteTrade } from './quote'
import { type Rules, mandateScVal } from './rules'
import { addr, i128, list, u128, u32, u64 } from './scval'
import {
  AQUARIUS,
  COIN,
  COIN_ASSET,
  DEMO_MANDATE_ID,
  DEMO_TREASURY,
  FRIENDBOT_URL,
  FX_FEED,
  KEEL,
  QUOTE,
  QUOTE_ASSET,
  QUOTE_FEED,
  SOROSWAP_ROUTER,
  VENUES,
  chain,
} from './setup'

// Simulated reads need a source account but never load or charge it.
const SOURCE = DEMO_TREASURY
const BPS = 10_000n
const LEDGERS_PER_DAY = 17_280
const ALLOWANCE_DAYS = 90
const SWAP_DEADLINE_S = 600
const TEST_QUOTE = '500'
const TEST_QUOTE_MAX_XLM = '2000'
/** A trade is refused when the pool would pay less than this share of the quote. */
const MIN_OUT_BPS = 9_950n

/** A step that did not go through, in words the page can show. */
export class ActionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ActionError'
  }
}

const PAUSED = 'These rules are paused, so no keeper can trade.'

const CONTRACT_REASON: Readonly<Record<string, string>> = {
  Paused: PAUSED,
  StaleOracle: 'The Reflector rate is too old right now, so the contract refuses to trade.',
  InsideBand: 'Somebody repaired this pool first.',
  DailyCapExceeded: 'The daily budget is used up.',
}

function reasonFor(code: number | undefined, fallback: string): string {
  const name = code === undefined ? undefined : KEEL_ERRORS[code]
  if (name === undefined) return fallback
  return CONTRACT_REASON[name] ?? `The contract refused: ${name}.`
}

function landed(sent: Submitted): Extract<Submitted, { ok: true }> {
  if (sent.ok) return sent
  throw new ActionError(reasonFor(sent.code, `The transaction ${sent.reason}.`))
}

async function submit(signer: Signer, operation: xdr.Operation) {
  try {
    const { tx } = await prepare(chain, signer, operation)
    return landed(await send(chain, signer, tx))
  } catch (error) {
    if (!(error instanceof SimulationError)) throw error
    throw new ActionError(reasonFor(error.code, 'The network refused this call.'))
  }
}

export interface Balances {
  coin: bigint
  quote: bigint
}

/** A missing account or trustline holds nothing, and the token contract fails the read. */
async function balanceOf(token: string, owner: string): Promise<bigint> {
  try {
    return decodeInt(await read(chain, owner, balanceOp(token, owner)), 'balance')
  } catch (error) {
    if (error instanceof SimulationError) return 0n
    throw error
  }
}

export async function readBalances(owner: string): Promise<Balances> {
  const [coin, quote] = await Promise.all([balanceOf(COIN.sac, owner), balanceOf(QUOTE.sac, owner)])
  return { coin, quote }
}

const exists = (address: string): Promise<boolean> =>
  chain.server.getAccount(address).then(
    () => true,
    () => false,
  )

/** Opens the account with friendbot, then buys test USDC for part of its test XLM. */
export async function getTestMoney(signer: Signer): Promise<string> {
  if (!(await exists(signer.address))) {
    await chain.server.fundAddress(signer.address, FRIENDBOT_URL)
  }
  const sent = await sendClassic(chain, signer, [
    Operation.changeTrust({ asset: QUOTE_ASSET }),
    Operation.changeTrust({ asset: COIN_ASSET }),
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: TEST_QUOTE_MAX_XLM,
      destination: signer.address,
      destAsset: QUOTE_ASSET,
      destAmount: TEST_QUOTE,
      path: [],
    }),
  ])
  return landed(sent).hash
}

export interface MandateNow {
  id: number
  mandate: MandateView
  state: MandateStateView
}

export async function readMandate(id: number): Promise<MandateNow> {
  const [mandate, state] = await Promise.all([
    read(chain, SOURCE, mandateOp(KEEL, id)).then(decodeMandate),
    read(chain, SOURCE, stateOp(KEEL, id)).then(decodeState),
  ])
  return { id, mandate, state }
}

/** The pools as the contract sees them; every mandate here lists the same two. */
export async function readPools(id: number = DEMO_MANDATE_ID): Promise<VenueStatus[]> {
  try {
    return decodeStatus(await read(chain, SOURCE, statusOp(KEEL, id)))
  } catch (error) {
    if (!(error instanceof SimulationError)) throw error
    throw new ActionError(reasonFor(error.code, 'The contract could not price the pools.'))
  }
}

const feeOf = async (address: string): Promise<bigint> =>
  decodeInt(await read(chain, SOURCE, feeFractionOp(address)), 'fee fraction')

let fees: Promise<ReadonlyMap<string, bigint>> | null = null

// Pool fees never change, so one read serves the whole visit.
function aquariusFees(): Promise<ReadonlyMap<string, bigint>> {
  const pools = VENUES.filter((v) => v.kind === 'aquarius')
  fees ??= Promise.all(pools.map(async (v) => [v.address, await feeOf(v.address)] as const)).then(
    (entries) => new Map(entries),
    (error: unknown) => {
      fees = null
      throw error
    },
  )
  return fees
}

/** The math of one pool, for quotes that need no further reads. */
export const readModel = async (pool: VenueStatus): Promise<VenueModel> =>
  venueModel(pool.venue, await aquariusFees())

function swapOp(user: string, pool: VenueStatus, side: Side, amountIn: bigint, minOut: bigint) {
  const [tokenIn, tokenOut] = side === 'sell' ? [COIN.sac, QUOTE.sac] : [QUOTE.sac, COIN.sac]
  if (pool.venue.kind === 'aquarius') {
    return call(AQUARIUS.router, 'swap', [
      addr(user),
      list(AQUARIUS.tokens.map(addr)),
      addr(tokenIn),
      addr(tokenOut),
      xdr.ScVal.scvBytes(AQUARIUS.poolIndex),
      u128(amountIn),
      u128(minOut),
    ])
  }
  return call(SOROSWAP_ROUTER, 'swap_exact_tokens_for_tokens', [
    i128(amountIn),
    i128(minOut),
    list([addr(tokenIn), addr(tokenOut)]),
    addr(user),
    u64(BigInt(Math.floor(Date.now() / 1_000) + SWAP_DEADLINE_S)),
  ])
}

/** An ordinary trade by the visitor on the pool itself; Keel plays no part in it. */
export async function tradeOnPool(
  signer: Signer,
  venueIdx: number,
  side: Side,
  amountIn: bigint,
): Promise<PoolQuote & { hash: string }> {
  const [pools, balances] = await Promise.all([readPools(), readBalances(signer.address)])
  const pool = pools[venueIdx]
  if (!pool) throw new ActionError('This pool is not listed.')
  const held = side === 'buy' ? balances.quote : balances.coin
  if (amountIn > held) {
    throw new ActionError(`You hold too little ${side === 'buy' ? QUOTE.code : COIN.code}.`)
  }
  const quoted = quoteTrade(await readModel(pool), pool, side, amountIn)
  const minOut = mulDivFloor(quoted.amountOut, MIN_OUT_BPS, BPS)
  const sent = await submit(signer, swapOp(signer.address, pool, side, amountIn, minOut))
  return { ...quoted, hash: sent.hash }
}

const lesser = (a: bigint, b: bigint): bigint => (a < b ? a : b)

const allowanceOf = async (token: string, owner: string): Promise<bigint> =>
  decodeInt(await read(chain, SOURCE, allowanceOp(token, owner, KEEL)), 'allowance')

/** What Keel can still draw from a treasury: its balance or its allowance, whichever is lower. */
export async function readDrawable(treasury: string): Promise<Balances> {
  const [balances, coin, quote] = await Promise.all([
    readBalances(treasury),
    allowanceOf(COIN.sac, treasury),
    allowanceOf(QUOTE.sac, treasury),
  ])
  return { coin: lesser(balances.coin, coin), quote: lesser(balances.quote, quote) }
}

export interface Repair {
  side: Side
  receipt: ReceiptView
  hash: string
}

const SKIPPED: Readonly<Record<Limit, string>> = {
  fair: 'The gap is smaller than the pool fee, so no trade would earn anything.',
  execution: 'The gap is too small for a trade at a fair average price.',
  'trade-cap': 'The largest trade in these rules is too small.',
  'daily-cap': 'The daily budget is used up.',
  inventory: 'This treasury has none of the coin this repair needs, or its allowance is used up.',
}

export type RepairPlan =
  { kind: 'trade'; plan: TradePlan } | { kind: 'fair' } | { kind: 'blocked'; reason: string }

/** The trade a keeper would send for this pool now, sized as `pnpm keeper` does. */
export async function planRepair(mandateId: number, venueIdx: number): Promise<RepairPlan> {
  const [{ mandate, state }, statuses, poolFees] = await Promise.all([
    readMandate(mandateId),
    readPools(mandateId),
    aquariusFees(),
  ])
  if (state.paused) return { kind: 'blocked', reason: PAUSED }
  const snapshot = {
    mandateId,
    // Only keepers that wait a few ledgers for others compare this; a visitor acts at once.
    ledger: 0,
    closeTime: Math.floor(Date.now() / 1_000),
    mandate,
    state,
    statuses,
    aquariusFees: poolFees,
  }
  const { triaged } = triage(snapshot, new Map(), 0)
  const chosen = triaged.filter((t) => t.venueIdx === venueIdx)
  const [decision] = decide(snapshot, chosen, await readDrawable(mandate.treasury))
  if (decision?.kind === 'trade') return { kind: 'trade', plan: decision.plan }
  if (decision?.kind === 'skip') return { kind: 'blocked', reason: SKIPPED[decision.reason] }
  return { kind: 'fair' }
}

/** One keeper call: plan the trade against the newest ledger, send it and return the receipt. */
export async function repair(signer: Signer, mandateId: number, venueIdx: number): Promise<Repair> {
  const planned = await planRepair(mandateId, venueIdx)
  if (planned.kind === 'fair') {
    throw new ActionError('This pool is on its real rate. There is nothing to repair.')
  }
  if (planned.kind === 'blocked') throw new ActionError(planned.reason)
  const { side, amountIn, minOut } = planned.plan
  const sent = await submit(
    signer,
    rebalanceOp({
      keel: KEEL,
      keeper: signer.address,
      id: mandateId,
      venueIdx,
      side,
      amountIn,
      minOut,
    }),
  )
  if (!sent.returnValue) throw new ActionError('The network returned no receipt.')
  return { side, receipt: decodeReceipt(sent.returnValue), hash: sent.hash }
}

async function approve(signer: Signer, token: string, amount: bigint): Promise<string> {
  const { sequence } = await chain.server.getLatestLedger()
  const sent = await submit(
    signer,
    call(token, 'approve', [
      addr(signer.address),
      addr(KEEL),
      i128(amount),
      u32(sequence + ALLOWANCE_DAYS * LEDGERS_PER_DAY),
    ]),
  )
  return sent.hash
}

export const allowQuote = (signer: Signer, amount: bigint): Promise<string> =>
  approve(signer, QUOTE.sac, amount)

/** Lets Keel sell as much of the coin as `quoteAmount` is worth at the real rate. */
export async function allowCoin(signer: Signer, quoteAmount: bigint): Promise<string> {
  const [pool] = await readPools()
  if (!pool) throw new ActionError('The contract listed no pool.')
  const { hi } = fairFromStatus(pool)
  return approve(signer, COIN.sac, mulDivFloor(quoteAmount, PRICE_SCALE, hi))
}

const partsFor = (treasury: string) => ({
  treasury,
  coin: COIN.sac,
  quote: QUOTE.sac,
  fxFeed: FX_FEED,
  quoteFeed: QUOTE_FEED,
  venues: VENUES,
})

export async function signRules(
  signer: Signer,
  rules: Rules,
): Promise<{ id: number; hash: string }> {
  const sent = await submit(
    signer,
    call(KEEL, 'set_mandate', [
      addr(signer.address),
      mandateScVal(rules, partsFor(signer.address)),
    ]),
  )
  if (!sent.returnValue) throw new ActionError('The network returned no rule number.')
  return { id: Number(decodeInt(sent.returnValue, 'mandate id')), hash: sent.hash }
}

export async function changeRules(signer: Signer, id: number, rules: Rules): Promise<string> {
  const sent = await submit(
    signer,
    call(KEEL, 'update_mandate', [u32(id), mandateScVal(rules, partsFor(signer.address))]),
  )
  return sent.hash
}

export const setPaused = async (signer: Signer, id: number, paused: boolean): Promise<string> =>
  (await submit(signer, call(KEEL, paused ? 'pause' : 'resume', [u32(id)]))).hash

/** Budget left today under the rules. */
export const leftToday = ({ mandate, state }: MandateNow): bigint => {
  const left = mandate.terms.dailyCapQuote - spentToday(state, Math.floor(Date.now() / 1_000))
  return left > 0n ? left : 0n
}
