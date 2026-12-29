import { withRetry } from './rpc.js'
import type { Token } from './venues.js'

export interface TopOfBook {
  /** Best bid and ask in quote per coin; null on an empty side. */
  bid: number | null
  ask: number | null
}

interface Level {
  price: string
}

interface OrderBook {
  bids: Level[]
  asks: Level[]
}

export const assetParams = (
  prefix: 'selling' | 'buying' | 'base' | 'counter',
  token: Token,
): Record<string, string> => {
  if (token.issuer === null) return { [`${prefix}_asset_type`]: 'native' }
  return {
    [`${prefix}_asset_type`]: token.code.length <= 4 ? 'credit_alphanum4' : 'credit_alphanum12',
    [`${prefix}_asset_code`]: token.code,
    [`${prefix}_asset_issuer`]: token.issuer,
  }
}

/** SDEX best bid and ask for coin priced in quote, from Horizon's order book. */
export async function topOfBook(horizonUrl: string, coin: Token, quote: Token): Promise<TopOfBook> {
  const query = new URLSearchParams({
    ...assetParams('selling', coin),
    ...assetParams('buying', quote),
    limit: '1',
  })
  const book = await withRetry(async () => {
    const response = await fetch(`${horizonUrl}/order_book?${query}`, {
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) throw new Error(`order_book returned HTTP ${response.status}`)
    return (await response.json()) as OrderBook
  })
  const [bid] = book.bids
  const [ask] = book.asks
  return {
    bid: bid ? Number(bid.price) : null,
    ask: ask ? Number(ask.price) : null,
  }
}
