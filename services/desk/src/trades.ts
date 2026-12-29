import type { StoredEvent } from './events.js'
import type { Json } from './json.js'
import type { VenueKind } from './venues.js'

export interface Trade {
  id: string
  ledger: number
  time: string
  txHash: string
  tokenIn: string
  tokenOut: string
  amountIn: bigint
  amountOut: bigint
  /** Pool reserves right after the trade, in the venue's token order. */
  reservesAfter: bigint[] | null
}

export interface ReserveUpdate {
  id: string
  ledger: number
  time: string
  txHash: string
  reserves: bigint[]
}

const isString = (value: Json): value is string => typeof value === 'string'

const amounts = (value: Json): bigint[] | null =>
  Array.isArray(value) && value.every(isString) ? value.map((v) => BigInt(v)) : null

const field = (data: Json, key: string): bigint | null => {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const value = data[key]
  return typeof value === 'string' ? BigInt(value) : null
}

const isAquariusReserves = (event: StoredEvent): boolean => event.topics[0] === 'update_reserves'
const isSoroswap = (event: StoredEvent, name: string): boolean =>
  event.topics[0] === 'SoroswapPair' && event.topics[1] === name

/** Reserves an Aquarius pool or Soroswap pair reported, from update_reserves or sync events. */
export function parseReserveUpdates(
  kind: VenueKind,
  events: readonly StoredEvent[],
): ReserveUpdate[] {
  return events.flatMap((event) => {
    const reserves =
      kind === 'soroswap'
        ? isSoroswap(event, 'sync')
          ? [field(event.data, 'new_reserve_0'), field(event.data, 'new_reserve_1')]
          : null
        : isAquariusReserves(event)
          ? amounts(event.data)
          : null
    if (!reserves || reserves.some((r) => r === null)) return []
    const { id, ledger, ledgerClosedAt: time, txHash } = event
    return [{ id, ledger, time, txHash, reserves: reserves as bigint[] }]
  })
}

/** Walks from `start` in `step` direction while events stay in the same transaction. */
function findInTx(
  events: readonly StoredEvent[],
  start: number,
  step: 1 | -1,
  match: (event: StoredEvent) => boolean,
): StoredEvent | undefined {
  const txHash = events[start]?.txHash
  for (let i = start + step; i >= 0 && i < events.length; i += step) {
    const event = events[i]!
    if (event.txHash !== txHash) return undefined
    if (match(event)) return event
  }
  return undefined
}

const base = (event: StoredEvent) => ({
  id: event.id,
  ledger: event.ledger,
  time: event.ledgerClosedAt,
  txHash: event.txHash,
})

/** Aquarius emits ("trade", token_in, token_out, user) => [in, out, protocol_fee], then update_reserves. */
function aquariusTrades(events: readonly StoredEvent[]): Trade[] {
  return events.flatMap((event, index) => {
    if (event.topics[0] !== 'trade') return []
    const [, tokenIn, tokenOut] = event.topics
    const values = amounts(event.data)
    if (!isString(tokenIn ?? null) || !isString(tokenOut ?? null) || !values || values.length < 2) {
      return []
    }
    const after = findInTx(events, index, 1, isAquariusReserves)
    return [
      {
        ...base(event),
        tokenIn: tokenIn as string,
        tokenOut: tokenOut as string,
        amountIn: values[0]!,
        amountOut: values[1]!,
        reservesAfter: after ? amounts(after.data) : null,
      },
    ]
  })
}

/** Soroswap pairs emit ("SoroswapPair", "sync") with the new reserves, then ("SoroswapPair", "swap"). */
function soroswapTrades(tokens: readonly string[], events: readonly StoredEvent[]): Trade[] {
  const [token0, token1] = tokens
  if (!token0 || !token1) return []
  return events.flatMap((event, index) => {
    if (!isSoroswap(event, 'swap')) return []
    const [in0, out0, in1, out1] = [
      'amount_0_in',
      'amount_0_out',
      'amount_1_in',
      'amount_1_out',
    ].map((key) => field(event.data, key) ?? 0n) as [bigint, bigint, bigint, bigint]
    const zeroForOne = in0 - out0 > 0n
    const sync = findInTx(events, index, -1, (prev) => isSoroswap(prev, 'sync'))
    return [
      {
        ...base(event),
        tokenIn: zeroForOne ? token0 : token1,
        tokenOut: zeroForOne ? token1 : token0,
        amountIn: zeroForOne ? in0 - out0 : in1 - out1,
        amountOut: zeroForOne ? out1 - in1 : out0 - in0,
        reservesAfter: sync
          ? [field(sync.data, 'new_reserve_0') ?? 0n, field(sync.data, 'new_reserve_1') ?? 0n]
          : null,
      },
    ]
  })
}

/** Every swap through the venue, in event order. `tokens` is the venue's token order. */
export function parseTrades(
  kind: VenueKind,
  tokens: readonly string[],
  events: readonly StoredEvent[],
): Trade[] {
  return kind === 'soroswap' ? soroswapTrades(tokens, events) : aquariusTrades(events)
}

export interface MarketTrade {
  /** `buy` when the trader received the coin, `sell` when the trader paid it in. */
  side: 'buy' | 'sell'
  coinAmount: bigint
  quoteAmount: bigint
}

/** The trade seen from the coin/quote market, or null when it swapped other tokens of the pool. */
export function toMarketTrade(trade: Trade, coin: string, quote: string): MarketTrade | null {
  if (trade.tokenIn === quote && trade.tokenOut === coin) {
    return { side: 'buy', coinAmount: trade.amountOut, quoteAmount: trade.amountIn }
  }
  if (trade.tokenIn === coin && trade.tokenOut === quote) {
    return { side: 'sell', coinAmount: trade.amountIn, quoteAmount: trade.amountOut }
  }
  return null
}
