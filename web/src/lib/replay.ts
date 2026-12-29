import type { ReplayRow, ReplaySummary } from '@/api/types'
import { formatHours, formatUsdFine } from './format'
import { currencyOfCoin, currencyPhrase } from './peg'

// Past this whole-market discount the gap is about trust in the coin, so a pool replay is not
// the headline and its gain needs the redeem-at-par caveat.
export const TRUST_GAP_BPS = 2_000

export const venueOfLabel = (label: string): string => label.split(' ')[0] ?? label

/** "Mykobo EURC" from "Aquarius Mykobo EURC/sUSD"; the pair may list either token first. */
export function coinOfLabel(label: string, coin: string): string {
  const pair = label.split(' ').slice(1).join(' ')
  return pair.split('/').find((part) => part.endsWith(coin)) ?? coin
}

export const hasTrustGap = (row: ReplayRow): boolean =>
  row.market_vwap_deviation_bps !== null && Math.abs(row.market_vwap_deviation_bps) >= TRUST_GAP_BPS

const hoursSaved = (row: ReplayRow): number =>
  row.observed_hours_outside_band - row.kept_hours_outside_band

/** Most hours saved first; coins the wider market prices far off go last. */
export function rankVenues(rows: readonly ReplayRow[]): ReplayRow[] {
  return [...rows].sort(
    (a, b) => Number(hasTrustGap(a)) - Number(hasTrustGap(b)) || hoursSaved(b) - hoursSaved(a),
  )
}

/** The venue to open first: the top of the ranking. */
export const defaultVenue = (summary: ReplaySummary): string | null =>
  rankVenues(summary.venues)[0]?.venue ?? null

// One decimal, so a 172.9 hour window never reads as 7 days next to "off peg 173 hours".
const days = (hours: number): string => String(Math.max(1, Math.round((hours / 24) * 10) / 10))

const times = (count: number): string =>
  count === 1 ? 'once' : count === 2 ? 'twice' : `${count} times`

export interface ReplayHeadline {
  window: string
  observed: string
  kept: string
  action: string
}

export function replayHeadline(row: ReplayRow): ReplayHeadline {
  const earned = formatUsdFine(row.treasury_net_usd)
  const keepers = formatUsdFine(row.bounty_usd)
  return {
    window: `${days(row.window_hours)} days`,
    observed: formatHours(row.observed_hours_outside_band),
    kept: formatHours(row.kept_hours_outside_band),
    action:
      row.interventions === 0
        ? 'Keel would not have needed to trade.'
        : `Keel would have traded ${times(row.interventions)}, the issuer would have earned ${earned}, keepers ${keepers}.`,
  }
}

const direction = (bps: number): string => (bps < 0 ? 'below' : 'above')

/** "NGNC traded 7.3% below the naira on all Stellar markets". */
export function marketDiscount(row: ReplayRow): string | null {
  const bps = row.market_vwap_deviation_bps
  if (bps === null) return null
  const percent = `${(Math.round(Math.abs(bps) / 10) / 10).toFixed(1)}%`
  const coin = coinOfLabel(row.label, row.coin)
  const currency = currencyPhrase(currencyOfCoin(row.coin))
  return `${coin} traded ${percent} ${direction(bps)} ${currency} on all Stellar markets`
}

/** "about 55% below the euro on every Stellar market", only for a trust gap. */
export function trustNote(row: ReplayRow): string | null {
  const bps = row.market_vwap_deviation_bps
  if (!hasTrustGap(row) || bps === null) return null
  const currency = currencyPhrase(currencyOfCoin(row.coin))
  return `about ${Math.round(Math.abs(bps) / 100)}% ${direction(bps)} ${currency} on every Stellar market`
}

/** Plain caveats a reader needs before trusting a venue's gain. */
export function replayCaveats(row: ReplayRow, summary: ReplaySummary): string[] {
  const coin = coinOfLabel(row.label, row.coin)
  const note = trustNote(row)
  const trust =
    note === null
      ? []
      : [`${coin} trades ${note}, so this gain only holds if the issuer redeems at par.`]
  const median = summary.susd_check?.reserve_price_usdc.median
  const susd =
    row.quote === 'sUSD' && median !== undefined
      ? [
          `sUSD has no Reflector price, so it is counted as $1; on Stellar it trades near $${median.toFixed(2)}.`,
        ]
      : []
  return [...trust, ...susd]
}

const TOKEN_NAME: Readonly<Record<string, string>> = { susd: 'sUSD', tbrl: 'tBRL' }

/** "Aquarius USDC/EURC concentrated" from the id "aqua-usdc-eurc-conc". */
export function venueOfId(id: string): string {
  const [venue = '', ...rest] = id.split('-')
  const concentrated = rest.at(-1) === 'conc'
  const tokens = (concentrated ? rest.slice(0, -1) : rest).map(
    (token) => TOKEN_NAME[token] ?? token.toUpperCase(),
  )
  const name = venue === 'aqua' ? 'Aquarius' : venue.charAt(0).toUpperCase() + venue.slice(1)
  return `${name} ${tokens.join('/')}${concentrated ? ' concentrated' : ''}`
}

const EXCLUDED_REASON: readonly (readonly [string, string])[] = [
  ['no Reflector price', 'no real rate for one of its coins'],
  ['not a constant-product', 'Keel does not trade this pool type'],
]

export function excludedReason(reason: string): string {
  return EXCLUDED_REASON.find(([match]) => reason.includes(match))?.[1] ?? reason
}
