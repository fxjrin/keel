import { formatPercent } from './format'

const CURRENCY_BY_COIN: Readonly<Record<string, string>> = {
  NGNC: 'naira',
  EURC: 'euro',
  GBPC: 'British pound',
  tBRL: 'Brazilian real',
}

const CURRENCY_BY_SYMBOL: Readonly<Record<string, string>> = {
  EUR: 'euro',
  BRL: 'Brazilian real',
  NGN: 'naira',
  GBP: 'British pound',
}

// Shared codes such as EURC need the issuer's name to tell Circle's coin from Mykobo's.
const ISSUER_NAME: Readonly<Record<string, string>> = {
  'circle.com': 'Circle',
  'mykobo.co': 'Mykobo',
}

export const currencyOfCoin = (coin: string): string | null => CURRENCY_BY_COIN[coin] ?? null

export const currencyOfSymbol = (symbol: string): string | null =>
  CURRENCY_BY_SYMBOL[symbol] ?? null

/** "the euro", or "its real rate" when the coin's currency is not known. */
export const currencyPhrase = (currency: string | null): string =>
  currency === null ? 'its real rate' : `the ${currency}`

export function coinName(coin: string, domain: string | null): string {
  const issuer = domain === null ? undefined : ISSUER_NAME[domain]
  return issuer ? `${issuer} ${coin}` : coin
}

export type Direction = 'above' | 'below'

export interface OffBy {
  percent: string
  /** Null when the gap rounds to 0.0%. */
  direction: Direction | null
}

export function offBy(bps: number): OffBy {
  const percent = formatPercent(bps)
  const direction = percent === '0.0%' ? null : bps > 0 ? 'above' : 'below'
  return { percent, direction }
}

/** "10.8% below", or "0.0%" for a gap that rounds away. */
export function offByText(bps: number): string {
  const { percent, direction } = offBy(bps)
  return direction ? `${percent} ${direction}` : percent
}

/** Whole bps decide the state, so it always agrees with the bps shown beside it. */
export const isOnPeg = (bps: number, bandBps: number): boolean =>
  Math.round(Math.abs(bps)) <= bandBps

/** What one coin fetches in the pool, in units of the currency it promises: 0.892 for -1,084 bps. */
export const unitValue = (deviationBps: number): number => 1 + deviationBps / 10_000

const unitFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
})

/** "0.892" for -1,084 bps. */
export const unitValueNumber = (deviationBps: number): string =>
  unitFormat.format(unitValue(deviationBps))

/** "0.892 naira", or a bare number when the currency is unknown. */
export function unitValueText(deviationBps: number, currency: string | null): string {
  const value = unitValueNumber(deviationBps)
  return currency === null ? value : `${value} ${currency}`
}

// The meter's half width; a pool further off sits at the end.
const METER_RANGE_BPS = 1_500

/**
 * Where a price sits on the meter, from -1 (left end) through 0 (real rate) to 1 (right end).
 * The square root widens small gaps, so a 0.5% range stays visible next to a 10% gap.
 */
export function meterPosition(bps: number): number {
  const ratio = Math.min(1, Math.abs(bps) / METER_RANGE_BPS)
  return Math.sign(bps) * Math.sqrt(ratio)
}

/** "10.8% too cheap", "4.5% too pricey" "18.3x the real rate" or "Fair price" in range. */
export function priceVerdict(bps: number, bandBps: number): string {
  if (isOnPeg(bps, bandBps)) return 'Fair price'
  // A percentage stops meaning anything to a reader once the price has more than doubled.
  if (bps >= 10_000) return `${unitValue(bps).toFixed(1)}x the real rate`
  return `${formatPercent(bps)} ${bps < 0 ? 'too cheap' : 'too pricey'}`
}
