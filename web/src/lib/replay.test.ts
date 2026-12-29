import { describe, expect, it } from 'vitest'
import { replaySummaryFixture } from '@/fixtures/replay'
import {
  coinOfLabel,
  defaultVenue,
  excludedReason,
  venueOfId,
  marketDiscount,
  rankVenues,
  replayCaveats,
  replayHeadline,
} from './replay'

const summary = replaySummaryFixture()
const rowOf = (venue: string) => {
  const row = summary.venues.find((r) => r.venue === venue)
  if (!row) throw new Error(`no fixture row ${venue}`)
  return row
}

describe('rankVenues', () => {
  it('puts coins the whole market prices far off after the rest', () => {
    expect(rankVenues(summary.venues).map((r) => r.venue)).toEqual([
      'aqua-ngnc-usdc',
      'soroswap-ngnc-usdc',
      'soroswap-usdc-eurc',
      'aqua-mykobo-eurc-susd',
    ])
  })
})

describe('defaultVenue', () => {
  it('opens on the most hours saved, skipping coins the market prices far off', () => {
    expect(defaultVenue(summary)).toBe('aqua-ngnc-usdc')
  })
})

describe('replayHeadline', () => {
  it('says what happened and what Keel would have done', () => {
    expect(replayHeadline(rowOf('aqua-ngnc-usdc'))).toEqual({
      window: '7.2 days',
      observed: '173 hours',
      kept: '9.5 hours',
      action:
        'Keel would have traded 29 times, the issuer would have earned $0.06, keepers $0.0067.',
    })
  })

  it('says so when Keel would not have traded', () => {
    expect(replayHeadline(rowOf('soroswap-usdc-eurc')).action).toBe(
      'Keel would not have needed to trade.',
    )
  })
})

describe('caveats and market discount', () => {
  it('flags a coin the whole market prices far below its currency', () => {
    expect(replayCaveats(rowOf('aqua-mykobo-eurc-susd'), summary)).toEqual([
      'Mykobo EURC trades about 55% below the euro on every Stellar market, so this gain only holds if the issuer redeems at par.',
      'sUSD has no Reflector price, so it is counted as $1; on Stellar it trades near $0.99.',
    ])
    expect(replayCaveats(rowOf('aqua-ngnc-usdc'), summary)).toEqual([])
  })

  it('states the whole-market discount in words', () => {
    expect(marketDiscount(rowOf('aqua-ngnc-usdc'))).toBe(
      'NGNC traded 7.3% below the naira on all Stellar markets',
    )
  })

  it('finds the coin in labels that list either token first', () => {
    expect(coinOfLabel('Soroswap USDC/EURC', 'EURC')).toBe('EURC')
    expect(coinOfLabel('Aquarius Mykobo EURC/sUSD', 'EURC')).toBe('Mykobo EURC')
  })

  it('names a venue from its id', () => {
    expect(venueOfId('aqua-usdc-eurc-conc')).toBe('Aquarius USDC/EURC concentrated')
    expect(venueOfId('aqua-usdc-susd-eurc')).toBe('Aquarius USDC/sUSD/EURC')
    expect(venueOfId('soroswap-ngnc-xlm')).toBe('Soroswap NGNC/XLM')
  })

  it('rewords exclusion reasons', () => {
    expect(
      excludedReason('not a constant-product pool; keel trades constant-product venues only'),
    ).toBe('Keel does not trade this pool type')
  })
})
