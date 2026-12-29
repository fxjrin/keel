import { rpc } from '@stellar/stellar-sdk'
import type { DeskConfig } from './config.js'
import { type DeskRow, type LivePrices, type VenueReading, buildRow, liveFair } from './desk.js'
import type { EventLog } from './history.js'
import { type TopOfBook, topOfBook } from './horizon.js'
import { geometricMid, spotPrice } from './math.js'
import {
  type OraclePrice,
  type VenueLayout,
  estimateSwap,
  readLastPrice,
  readLayout,
  readReserves,
} from './reads.js'
import type { Reader } from './rpc.js'
import { type SeriesPoint, type TradePoint, historyPoints, tradePoints } from './series.js'
import {
  appendSamples,
  loadSamplePoints,
  samplePoint,
  toOracleSample,
  toSample,
} from './samples.js'
import { type Feed, TOKENS, VENUES, type Venue, isConstantProduct } from './venues.js'

/** Symbols the desk reads every pass; BRL and MXN have no venue yet but are kept for coverage. */
export const SYMBOLS: Readonly<Record<Feed, readonly string[]>> = {
  fx: ['NGN', 'EUR', 'GBP', 'BRL', 'MXN'],
  cex: ['USDC', 'EURC', 'XLM'],
}

const WEEK_SECONDS = 7 * 24 * 3600
// Ten whole coins: large enough to clear rounding, small enough to read as a mid price.
const PROBE_COINS = 10n

export interface Snapshot {
  updated_at: string
  ledger: number
  rows: DeskRow[]
}

export interface Series {
  venue: string
  label: string
  coin: string
  quote: string
  /** Deviation from fair at each recorded pool price change and each sampler pass, by time. */
  line: SeriesPoint[]
  trades: TradePoint[]
}

export interface Sampler {
  latest(): Snapshot | undefined
  tick(): Promise<Snapshot>
  series(venueId: string): Series | undefined
}

async function readPrices(reader: Reader): Promise<LivePrices> {
  const read = async (feed: Feed) =>
    Object.fromEntries(
      await Promise.all(
        SYMBOLS[feed].map(
          async (symbol) => [symbol, await readLastPrice(reader, feed, symbol)] as const,
        ),
      ),
    ) as Record<string, OraclePrice | null>
  const [fx, cex] = await Promise.all([read('fx'), read('cex')])
  return { fx, cex }
}

/** Mid of a two-sided estimate_swap quote of PROBE_COINS coins, for pools not priced by reserves. */
async function quotedMid(
  reader: Reader,
  venue: Venue,
  layout: VenueLayout,
  fair: bigint | null,
): Promise<bigint> {
  const coin = TOKENS[venue.coin]
  const quote = TOKENS[venue.quote]
  const coinIndex = layout.tokens.indexOf(coin.contract)
  const quoteIndex = layout.tokens.indexOf(quote.contract)
  const coinIn = PROBE_COINS * 10n ** BigInt(coin.decimals)
  const quoteIn = fair
    ? (PROBE_COINS * fair * 10n ** BigInt(quote.decimals)) / 10n ** 14n
    : PROBE_COINS * 10n ** BigInt(quote.decimals)
  const [quoteOut, coinOut] = await Promise.all([
    estimateSwap(reader, venue, coinIndex, quoteIndex, coinIn),
    estimateSwap(reader, venue, quoteIndex, coinIndex, quoteIn),
  ])
  const bid = spotPrice(coinIn, quoteOut, coin.decimals, quote.decimals)
  const ask = spotPrice(coinOut, quoteIn, coin.decimals, quote.decimals)
  return geometricMid(bid, ask)
}

export async function createSampler(
  config: DeskConfig,
  log: EventLog,
  warn: (message: string) => void,
): Promise<Sampler> {
  const server = new rpc.Server(config.rpcUrl)
  const reader: Reader = {
    server,
    networkPassphrase: config.networkPassphrase,
    source: config.reader,
  }
  const layouts = new Map(
    await Promise.all(
      VENUES.map(async (venue) => [venue.id, await readLayout(reader, venue)] as const),
    ),
  )
  const layoutOf = (venue: Venue): VenueLayout => layouts.get(venue.id)!
  let samplePoints = await loadSamplePoints(config.evidenceDir)
  let snapshot: Snapshot | undefined

  const tradesOf = (venue: Venue): TradePoint[] =>
    tradePoints(venue, layoutOf(venue).tokens, log.events(venue.id), log.book())

  async function readVenue(
    venue: Venue,
    ledger: number,
    at: Date,
    prices: LivePrices,
    books: Map<string, Promise<TopOfBook | null>>,
  ): Promise<DeskRow> {
    const layout = layoutOf(venue)
    const coin = TOKENS[venue.coin]
    const quote = TOKENS[venue.quote]
    const bookKey = `${coin.contract}/${quote.contract}`
    if (!books.has(bookKey)) {
      books.set(
        bookKey,
        topOfBook(config.horizonUrl, coin, quote).catch((error: unknown) => {
          warn(`order book ${coin.code}/${quote.code}: ${message(error)}`)
          return null
        }),
      )
    }
    const [reserves, mid, sdex] = await Promise.all([
      isConstantProduct(venue.kind) ? readReserves(reader, venue) : Promise.resolve(null),
      isConstantProduct(venue.kind)
        ? Promise.resolve(null)
        : quotedMid(reader, venue, layout, liveFair(venue, prices)),
      books.get(bookKey)!,
    ])
    const reading: VenueReading = {
      ledger,
      at,
      feeBps: layout.feeBps,
      protocolShareBps: layout.protocolShareBps,
      reserves: reserves
        ? {
            coin: reserves[layout.tokens.indexOf(coin.contract)] ?? 0n,
            quote: reserves[layout.tokens.indexOf(quote.contract)] ?? 0n,
          }
        : null,
      quotedMid: mid,
      sdex,
    }
    const since = Math.floor(at.getTime() / 1000) - WEEK_SECONDS
    const recent = tradesOf(venue).filter((t) => Date.parse(t.t) / 1000 >= since)
    return buildRow(venue, reading, prices, {
      trades7d: recent.length,
      lastTradeAt: recent.at(-1)?.t ?? null,
    })
  }

  return {
    latest: () => snapshot,
    series: (venueId) => {
      const venue = VENUES.find((v) => v.id === venueId)
      if (!venue) return undefined
      const history = historyPoints(venue, layoutOf(venue).tokens, log.events(venue.id), log.book())
      const line = [...history, ...(samplePoints.get(venue.id) ?? [])].sort((a, b) =>
        a.t < b.t ? -1 : a.t > b.t ? 1 : 0,
      )
      return {
        venue: venue.id,
        label: venue.label,
        coin: TOKENS[venue.coin].code,
        quote: TOKENS[venue.quote].code,
        line,
        trades: tradesOf(venue),
      }
    },
    tick: async () => {
      await log.tail().catch((error: unknown) => warn(`event tail: ${message(error)}`))
      const [latest, prices] = await Promise.all([server.getLatestLedger(), readPrices(reader)])
      const at = new Date()
      const books = new Map<string, Promise<TopOfBook | null>>()
      const rows = await Promise.all(
        VENUES.map((venue) =>
          readVenue(venue, latest.sequence, at, prices, books).catch((error: unknown) => {
            warn(`${venue.id}: ${message(error)}`)
            return snapshot?.rows.find((row) => row.venue_id === venue.id)
          }),
        ),
      )
      const present = rows.filter((row): row is DeskRow => row !== undefined)
      snapshot = { updated_at: at.toISOString(), ledger: latest.sequence, rows: present }
      const fresh = present.filter((row) => row.updated_at === snapshot!.updated_at).map(toSample)
      await appendSamples(config.evidenceDir, at, [
        toOracleSample(snapshot.updated_at, latest.sequence, prices),
        ...fresh,
      ])
      samplePoints = fresh.reduce((points, sample) => {
        const point = samplePoint(sample)
        return point
          ? points.set(sample.venue, [...(points.get(sample.venue) ?? []), point])
          : points
      }, new Map(samplePoints))
      return snapshot
    },
  }
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))
