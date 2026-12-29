import { describe, expect, it } from 'vitest'
import type { MandateView } from '@/testnet/lane'
import { mandateSentence } from './sentence'

const laneB: MandateView = {
  treasury: 'GAKYM4OTHE2H6CEYSTPTWGAAAFFGLVRADBR6QYU4UM5IGLGTXRHT5O4A',
  coin: 'CDMKH63IQLK3VHFDO455UON4CIEVMRDY6YGSVJTOXHH7F3AT35F7MEL5',
  quote: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  fxSymbol: 'BRL',
  quoteSymbol: 'USDC',
  crossSymbol: null,
  maxAgeS: 900,
  maxSourceGapBps: 0,
  quoteDepegBps: 100,
  bandBps: 50,
  weekendBandBps: 100,
  maxTradeQuote: 500000000n,
  dailyCapQuote: 5000000000n,
  keeperShareBps: 2000,
  keeperCapQuote: 10000000n,
  venues: [
    { kind: 'aquarius', address: 'CDQXWUG2J44RHJIUVOLEFRCNMGVUA2HTLHJIDHVBFLXWPJ4K3WPID6GN' },
    { kind: 'soroswap', address: 'CC4VRRUYO67NUV7SVGQHCKY7P4U3BKHKSSGPOZWHHFKKVZ4TG4XXVUCC' },
  ],
}

describe('mandateSentence', () => {
  it('states the caps, band, pools and keeper share in one sentence', () => {
    expect(mandateSentence(laneB, 'tBRL', 'USDC')).toBe(
      'Keel may spend up to 500 USDC a day, at most 50 USDC per trade, to keep tBRL within 0.5% of the real rate (1% on weekends), on these two pools; keepers get 20% of the gain, at most 1 USDC per trade.',
    )
  })

  it('handles micro caps and a single pool', () => {
    const laneA = {
      ...laneB,
      maxTradeQuote: 5000000n,
      dailyCapQuote: 20000000n,
      keeperShareBps: 1000,
      keeperCapQuote: 100000n,
      venues: laneB.venues.slice(0, 1),
    }
    expect(mandateSentence(laneA, 'EURC', 'USDC')).toBe(
      'Keel may spend up to 2 USDC a day, at most 0.5 USDC per trade, to keep EURC within 0.5% of the real rate (1% on weekends), on this pool; keepers get 10% of the gain, at most 0.01 USDC per trade.',
    )
  })
})
