import { formatBandPercent, formatUnits } from '@/lib/format'
import { type MandateView, TOKEN_DECIMALS } from '@/testnet/lane'

export const units = (raw: bigint): string => formatUnits(raw, TOKEN_DECIMALS)

const poolCount = (count: number): string =>
  count === 1 ? 'on this pool' : count === 2 ? 'on these two pools' : `on these ${count} pools`

type SpokenTerms = Pick<
  MandateView,
  | 'bandBps'
  | 'weekendBandBps'
  | 'dailyCapQuote'
  | 'maxTradeQuote'
  | 'keeperShareBps'
  | 'keeperCapQuote'
> & { venues: readonly unknown[] }

/** The whole mandate as one sentence a treasurer can check. */
export function mandateSentence(m: SpokenTerms, coin: string, quote: string): string {
  const band = formatBandPercent(m.bandBps)
  const weekend =
    m.weekendBandBps === m.bandBps ? '' : ` (${formatBandPercent(m.weekendBandBps)} on weekends)`
  return (
    `Keel may spend up to ${units(m.dailyCapQuote)} ${quote} a day, at most ` +
    `${units(m.maxTradeQuote)} ${quote} per trade, to keep ${coin} within ${band} of the real ` +
    `rate${weekend}, ${poolCount(m.venues.length)}; keepers get ` +
    `${formatBandPercent(m.keeperShareBps)} of the gain, at most ${units(m.keeperCapQuote)} ` +
    `${quote} per trade.`
  )
}
