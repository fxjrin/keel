import { PRICE_SCALE, fairPrice } from './math.js'
import { type OracleRound, priceAt } from './oracle.js'
import { type Feed, TOKENS, type Token, type UsdSource, type Venue } from './venues.js'

export type PriceBook = Readonly<Record<Feed, readonly OracleRound[]>>

export const fixedUsdPrice = (usd: number): bigint =>
  BigInt(Math.round(usd * 1e6)) * (PRICE_SCALE / 1_000_000n)

/** USD per whole token at `at` (seconds), 14 decimals, or null when the token has no price source. */
export function usdAt(source: UsdSource, book: PriceBook, at: number): bigint | null {
  if (source === null) return null
  if ('fixedUsd' in source) return fixedUsdPrice(source.fixedUsd)
  return priceAt(book[source.feed], source.symbol, at)?.price ?? null
}

/** Fair price of the venue's coin in quote units at `at`, or null without both prices. */
export function fairAt(venue: Venue, book: PriceBook, at: number): bigint | null {
  const coinUsd = usdAt(TOKENS[venue.coin].usd, book, at)
  const quoteUsd = usdAt(TOKENS[venue.quote].usd, book, at)
  return coinUsd && quoteUsd ? fairPrice(coinUsd, quoteUsd) : null
}

const BY_CONTRACT = new Map<string, Token>(Object.values(TOKENS).map((t) => [t.contract, t]))

export const tokenByContract = (contract: string): Token | undefined => BY_CONTRACT.get(contract)

/** USD value of a raw token amount at a 14-decimal USD price. */
export function usdValue(amount: bigint, decimals: number, usd: bigint): number {
  return Number((amount * usd) / 10n ** BigInt(decimals)) / Number(PRICE_SCALE)
}
