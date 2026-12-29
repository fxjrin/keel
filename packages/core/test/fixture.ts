import { BPS, PRICE_SCALE as P } from '../src/fixed.js'
import type { Fair, Reserves } from '../src/price.js'
import type { MandateTerms } from '../src/rules.js'

export const UNIT = 10_000_000n
export const EUR = 107_040_000_000_000n
export const FAIR: Fair = { lo: EUR, hi: EUR }
export const POOL_COIN = 100_000n * UNIT

/** Reserves with `POOL_COIN` coin whose spot sits `devBps` from the fixture fair price. */
export const pool = (devBps: bigint): Reserves => ({
  coin: POOL_COIN,
  quote: (((POOL_COIN * EUR) / P) * (BPS + devBps)) / BPS,
})

/** The contract tests' mandate: 20% share capped at 100, 2,000 per trade, 5,000 per day. */
export const TERMS: MandateTerms = {
  maxTradeQuote: 2_000n * UNIT,
  dailyCapQuote: 5_000n * UNIT,
  keeperShareBps: 2_000n,
  keeperCapQuote: 100n * UNIT,
}

export const LOOSE: MandateTerms = {
  maxTradeQuote: 10n ** 30n,
  dailyCapQuote: 10n ** 30n,
  keeperShareBps: 2_000n,
  keeperCapQuote: 10n ** 30n,
}
