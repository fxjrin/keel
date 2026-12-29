import { type Keypair } from '@stellar/stellar-sdk'
import { quoteStrictReceive, quoteStrictSend, swapChained } from './find-path.js'
import { BPS, UNIT, formatUnits, TOKEN_DECIMALS } from './math.js'
import { ensureXlm, invoke, log, trustlineBalance } from './net.js'
import { addr, i128 } from './scval.js'
import { CIRCLE_EURC, SAC } from './testnet.js'

export const FAUCET_MAX_PER_CALL = 200n * UNIT
export const MAX_XLM_PER_EURC = 100n

const INPUT_PADDING_BPS = 200n
const XLM_FEE_RESERVE = 50n * UNIT

export interface Dispensed {
  topUp?: string
  send: string
}

/** Thrown when the faucet holds too little EURC and no live route sells the rest at a sane price. */
export class FaucetShortError extends Error {
  constructor(
    readonly faucet: string,
    readonly shortfall: bigint,
    reason: string,
  ) {
    super(
      `EURC faucet ${faucet} is short by ${formatUnits(shortfall, TOKEN_DECIMALS)} EURC (${reason}); ` +
        `send testnet EURC from faucet.circle.com to ${faucet}`,
    )
  }
}

/**
 * Buys the faucet's EURC shortfall with XLM along the Aquarius path, at most MAX_XLM_PER_EURC each,
 * and never through a pool in `avoid`, so Keel never drains its own venues.
 */
async function topUp(
  faucet: Keypair,
  shortfall: bigint,
  avoid: readonly string[],
): Promise<string> {
  const short = (reason: string): FaucetShortError =>
    new FaucetShortError(faucet.publicKey(), shortfall, reason)
  const quote = await quoteStrictReceive(SAC.xlm, SAC.eurc, shortfall)
  if (!quote) throw short('no Aquarius path from XLM can pay it')
  if (quote.amount > shortfall * MAX_XLM_PER_EURC) {
    throw short(`the best path costs ${formatUnits(quote.amount, TOKEN_DECIMALS)} XLM`)
  }
  const amountIn = (quote.amount * (BPS + INPUT_PADDING_BPS)) / BPS
  const path = await quoteStrictSend(SAC.xlm, SAC.eurc, amountIn)
  if (!path || path.amount < shortfall) throw short('the path moved while quoting')
  if (path.pools.some((pool) => avoid.includes(pool)))
    throw short('the path runs through a Keel venue')
  await ensureXlm(faucet, amountIn + XLM_FEE_RESERVE)
  log(
    `faucet buys ${formatUnits(shortfall, TOKEN_DECIMALS)} EURC for up to ${formatUnits(amountIn, TOKEN_DECIMALS)} XLM via ${path.pools.join(', ')}`,
  )
  return swapChained(faucet, path, SAC.xlm, amountIn, shortfall)
}

/** Sends Circle EURC from the faucet, topping the faucet up first when its balance is short. */
export async function dispenseEurc(
  faucet: Keypair,
  to: string,
  amount: bigint,
  avoid: readonly string[],
): Promise<Dispensed> {
  if (to.startsWith('G') && (await trustlineBalance(to, CIRCLE_EURC)) === undefined) {
    throw new Error(`${to} has no Circle EURC trustline`)
  }
  const balance = (await trustlineBalance(faucet.publicKey(), CIRCLE_EURC)) ?? 0n
  const topUpHash = balance < amount ? await topUp(faucet, amount - balance, avoid) : undefined
  const sent = await invoke(faucet, SAC.eurc, 'transfer', [
    addr(faucet.publicKey()),
    addr(to),
    i128(amount),
  ])
  return topUpHash ? { topUp: topUpHash, send: sent.hash } : { send: sent.hash }
}
