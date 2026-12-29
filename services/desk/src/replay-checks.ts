import type { StoredEvent } from './events.js'
import type { EventLog } from './history.js'
import type { MarketCheck } from './market.js'
import type { VenueLayout } from './reads.js'
import { replayVenue } from './replay.js'
import type { VenueReplay } from './replay-report.js'
import { reservePath, reservesAtLedger } from './reserve-path.js'
import { stablePrice, stableSwapOut } from './stable.js'
import { parseReserveUpdates, parseTrades } from './trades.js'
import { TOKENS, type Venue, venueById } from './venues.js'

interface VerifiedRead {
  method: string
  result: unknown
}

interface VerifiedVenue {
  id: string
  token_contracts: string[]
  fee_bps: number
  protocol_fee_share_bps: number
  reads: VerifiedRead[]
}

/** The parts of evidence/mainnet-venues.json the replay needs. */
export interface VerifiedVenues {
  ledger: number
  venues: VerifiedVenue[]
}

const STABLE_POOL = 'aqua-usdc-susd-eurc'

const asStrings = (value: unknown, what: string): string[] => {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
    throw new TypeError(`${what} is not a list of strings`)
  }
  return value
}

function verifiedVenue(verified: VerifiedVenues, venue: Venue): VerifiedVenue {
  const found = verified.venues.find((v) => v.id === venue.id)
  if (!found)
    throw new Error(
      `${venue.id} is missing from mainnet-venues.json; run pnpm --filter @keel/desk verify`,
    )
  return found
}

const readResult = (v: VerifiedVenue, method: string): unknown =>
  v.reads.find((r) => r.method === method)?.result

function layoutOf(v: VerifiedVenue): VenueLayout {
  return {
    tokens: asStrings(v.token_contracts, `${v.id} token_contracts`),
    feeBps: v.fee_bps,
    protocolShareBps: v.protocol_fee_share_bps,
  }
}

function lastCoveredLedger(log: EventLog, venue: Venue, until: number): number {
  const ledgers = [venue.id, 'reflector-fx', 'reflector-cex'].map((id) => {
    const coverage = log.coverage(id)
    if (!coverage) throw new Error(`${id} has no backfill coverage; run pnpm backfill`)
    return coverage.lastLedger
  })
  return Math.min(until, ...ledgers)
}

export interface ReserveReadCheck {
  ledger: number
  read: string[]
  reconstructed: string[]
  matches: boolean
}

export interface VenueRun {
  replay: VenueReplay
  reserveRead: ReserveReadCheck | null
}

/**
 * Replays one venue over the ledgers every source covers. A venue with no events keeps the
 * reserves in mainnet-venues.json when they were read inside that range; otherwise the read must match the rebuilt path.
 */
export function runVenue(
  log: EventLog,
  verified: VerifiedVenues,
  venue: Venue,
  oracle: readonly StoredEvent[],
  until = Number.POSITIVE_INFINITY,
): VenueRun {
  const v = verifiedVenue(verified, venue)
  const layout = layoutOf(v)
  const lastLedger = lastCoveredLedger(log, venue, until)
  const events = log.events(venue.id).filter((e) => e.ledger <= lastLedger)
  const read = asStrings(readResult(v, 'get_reserves'), `${venue.id} get_reserves`).map(BigInt)
  const readInside = verified.ledger <= lastLedger
  if (events.length === 0 && !readInside) {
    throw new Error(`${venue.id}: no events and no reserve read inside the covered ledgers`)
  }
  const replay = replayVenue({
    venue,
    layout,
    events,
    oracle,
    lastLedger,
    ...(events.length === 0 ? { start: read } : {}),
  })
  if (events.length === 0 || !readInside) return { replay, reserveRead: null }
  const at = reservesAtLedger(reservePath(venue, layout, events), verified.ledger)
  const coinFirst = layout.tokens.indexOf(TOKENS[venue.coin].contract) === 0
  const reconstructed = coinFirst ? [at.coin, at.quote] : [at.quote, at.coin]
  return {
    replay,
    reserveRead: {
      ledger: verified.ledger,
      read: read.map(String),
      reconstructed: reconstructed.map(String),
      matches: reconstructed.every((r, i) => r === read[i]),
    },
  }
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

const round = (value: number, digits: number): number => Number(value.toFixed(digits))

export interface SusdCheck {
  pool: string
  amplification: string
  note: string
  reserve_price_usdc: {
    updates: number
    median: number
    min: number
    max: number
    first: number
    last: number
  }
  swap_price_usdc: {
    sells: number
    buys: number
    median_sell: number
    median_buy: number
    mid: number
  }
  /** How closely the invariant reproduces the recorded swap outputs. */
  invariant_check: {
    swaps: number
    median_error_bps: number
    p99_error_bps: number
    max_error_bps: number
  }
}

/** sUSD in USDC on the Aquarius USDC/sUSD/EURC stable pool: invariant price and swap prices. */
export function susdCheck(
  log: EventLog,
  verified: VerifiedVenues,
  from: string,
  to: string,
): SusdCheck {
  const venue = venueById(STABLE_POOL)!
  const v = verifiedVenue(verified, venue)
  const tokens = layoutOf(v).tokens
  const info = readResult(v, 'get_info') as { a?: unknown } | undefined
  if (typeof info?.a !== 'string') throw new TypeError(`${venue.id} get_info has no amplification`)
  const amp = BigInt(info.a)
  const sUsd = tokens.indexOf(TOKENS.SUSD.contract)
  const usdc = tokens.indexOf(TOKENS.USDC.contract)
  const all = log.events(venue.id)
  const events = all.filter((e) => e.ledgerClosedAt >= from && e.ledgerClosedAt <= to)
  const prices = parseReserveUpdates(venue.kind, events).map((u) =>
    stablePrice(u.reserves, amp, sUsd, usdc),
  )
  const trades = parseTrades(venue.kind, tokens, events)
  const between = (a: number, b: number) =>
    trades.filter((t) => t.tokenIn === tokens[a] && t.tokenOut === tokens[b])
  const sells = between(sUsd, usdc)
  const buys = between(usdc, sUsd)
  const sellPrice = median(sells.map((t) => Number(t.amountOut) / Number(t.amountIn)))
  const buyPrice = median(buys.map((t) => Number(t.amountIn) / Number(t.amountOut)))
  const updates = parseReserveUpdates(venue.kind, all)
  const errors = trades.flatMap((t) => {
    const before = updates[updates.findIndex((u) => u.id > t.id) - 1]
    if (!before || t.amountOut <= 0n) return []
    const out = stableSwapOut(
      before.reserves,
      amp,
      v.fee_bps,
      tokens.indexOf(t.tokenIn),
      tokens.indexOf(t.tokenOut),
      t.amountIn,
    )
    return [Math.abs(Number(out - t.amountOut)) / Number(t.amountOut)]
  })
  const sortedErrors = [...errors].sort((a, b) => a - b)
  const bps = (value: number | undefined): number => round((value ?? Number.NaN) * 10_000, 4)
  return {
    pool: venue.contract,
    amplification: info.a,
    note: 'sUSD has no Reflector feed; the replay values it at 1 USD',
    reserve_price_usdc: {
      updates: prices.length,
      median: round(median(prices), 6),
      min: round(Math.min(...prices), 6),
      max: round(Math.max(...prices), 6),
      first: round(prices[0] ?? Number.NaN, 6),
      last: round(prices.at(-1) ?? Number.NaN, 6),
    },
    swap_price_usdc: {
      sells: sells.length,
      buys: buys.length,
      median_sell: round(sellPrice, 6),
      median_buy: round(buyPrice, 6),
      mid: round(Math.sqrt(sellPrice * buyPrice), 6),
    },
    invariant_check: {
      swaps: errors.length,
      median_error_bps: bps(sortedErrors[sortedErrors.length >> 1]),
      p99_error_bps: bps(sortedErrors[Math.floor(sortedErrors.length * 0.99)]),
      max_error_bps: bps(sortedErrors.at(-1)),
    },
  }
}

// Beyond the weekday band a classic-market gap is a coin-level gap, not noise.
const MARKET_GAP_BPS = 50

/** Caveats a reader needs next to the venue's replay numbers. */
export function notesFor(venue: Venue, market: MarketCheck | undefined, susd: SusdCheck): string[] {
  const coin = TOKENS[venue.coin]
  const quote = TOKENS[venue.quote]
  const fixed = quote.usd && 'fixedUsd' in quote.usd ? quote.usd : null
  const gap = market?.vwap_deviation_bps ?? null
  return [
    ...(fixed
      ? [
          `${quote.code} has no Reflector feed and is valued at ${fixed.fixedUsd} USD; the keel contract needs a quote feed, so this mandate cannot be set on-chain as is.`,
          `The Aquarius stable pool priced ${quote.code} at ${susd.reserve_price_usdc.median} USDC (median over the window).`,
        ]
      : []),
    ...(quote.usd && 'feed' in quote.usd && venue.quote !== 'USDC'
      ? [`${quote.code} is not a dollar coin, so the quote depeg check is off.`]
      : []),
    ...(coin.homeDomain === 'mirrasets.com' ? ['GBPC is a mirror asset (mirrasets.com).'] : []),
    ...(market && gap !== null && Math.abs(gap) > MARKET_GAP_BPS
      ? [
          `Classic Stellar markets traded ${market.pair} ${gap} bps from the Reflector fair price over the window (${market.trades} trades), so most of this gap is in the coin's own price, not in this pool. A pool kept at fair would draw arbitrage flow from those markets that the replay does not model.`,
        ]
      : []),
  ]
}
