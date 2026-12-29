import { describe, expect, it } from 'vitest'
import type { LaneVenue } from './config'
import {
  type MandateView,
  type Rebalance,
  type VenueStatus,
  bandAt,
  bountyInQuote,
  dailyLeft,
  decodeEvent,
  decodeMandate,
  decodeStatus,
  deviationBps,
  haltReason,
  issuerGain,
  laneHistory,
  poolState,
} from './lane'

const KEEL = 'CCWGRVOAEYGWA6HBGSLHVNZY4WIYZ2GIBHFJG7Q4UHOPLT2OLTFIXU5A'
const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA'
const TBRL = 'CDMKH63IQLK3VHFDO455UON4CIEVMRDY6YGSVJTOXHH7F3AT35F7MEL5'
const AQUA_POOL = 'CDQXWUG2J44RHJIUVOLEFRCNMGVUA2HTLHJIDHVBFLXWPJ4K3WPID6GN'
const SORO_PAIR = 'CC4VRRUYO67NUV7SVGQHCKY7P4U3BKHKSSGPOZWHHFKKVZ4TG4XXVUCC'
const KEEPER = 'GDU4LTQOV6KZWOOTUDHV6PIRM5T7QZ6W2QDXGRGCYVKN4JVC6BOBGQJN'
const FAIR = 17634804772920n

// A receipt from the first Lane B rebalance on testnet.
const receipt: Rebalance = {
  kind: 'rebalance',
  ledger: 6336316,
  time: 1797705236,
  txHash: '90ad151ea4ec4a13f6882ea44e67816a752be4c87270af142f4718ae33db5761',
  mandateId: 1,
  venueIdx: 0,
  side: 'buy',
  amountIn: 132291000n,
  amountOut: 757747392n,
  fair: FAIR,
  s0Bps: -195,
  s1Bps: -63,
  edge: 1336273n,
  bounty: 1515491n,
  keeper: KEEPER,
}

const mandate: MandateView = {
  treasury: 'GAKYM4OTHE2H6CEYSTPTWGAAAFFGLVRADBR6QYU4UM5IGLGTXRHT5O4A',
  coin: TBRL,
  quote: USDC,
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
  venues: [{ kind: 'aquarius', address: AQUA_POOL }],
}

describe('decoding contract values', () => {
  it('reads status entries as scValToNative returns them', () => {
    const [status] = decodeStatus([
      {
        band_bps: 100,
        deviation_bps: -77n,
        fair: FAIR,
        reserve_coin: 113858157945n,
        reserve_quote: 19922050910n,
        spot: 17497253837202n,
        venue: ['AquariusCp', AQUA_POOL],
      },
    ])
    expect(status).toEqual({
      kind: 'aquarius',
      address: AQUA_POOL,
      fair: FAIR,
      spot: 17497253837202n,
      deviationBps: -77,
      bandBps: 100,
    })
  })

  it('reads a mandate with and without a cross feed', () => {
    const native = {
      band_bps: 50,
      coin: TBRL,
      cross_feed: ['Off'],
      daily_cap_quote: 5000000000n,
      fx_feed: { oracle: 'C1', symbol: 'BRL' },
      keeper_cap_quote: 10000000n,
      keeper_share_bps: 2000,
      max_age_s: 900n,
      max_source_gap_bps: 0,
      max_trade_quote: 500000000n,
      quote: USDC,
      quote_depeg_bps: 100,
      quote_feed: { oracle: 'C2', symbol: 'USDC' },
      treasury: mandate.treasury,
      venues: [
        ['AquariusCp', AQUA_POOL],
        ['Soroswap', SORO_PAIR],
      ],
      weekend_band_bps: 100,
    }
    expect(decodeMandate(native)).toMatchObject({ crossSymbol: null, maxAgeS: 900 })
    expect(
      decodeMandate({ ...native, cross_feed: ['On', { oracle: 'C2', symbol: 'EURC' }] })
        .crossSymbol,
    ).toBe('EURC')
  })

  it('decodes receipts and both kinds of reserve events', () => {
    const base = { ledger: 6336316, closedAt: '2026-12-19T18:33:56Z', txHash: 'ab' }
    expect(
      decodeEvent({
        ...base,
        contractId: KEEL,
        topic: ['rebalanced', 1],
        value: {
          amount_in: 132291000n,
          amount_out: 757747392n,
          bounty: 1515491n,
          edge: 1336273n,
          fair: FAIR,
          keeper: KEEPER,
          s0_bps: -195n,
          s1_bps: -63n,
          side: 0,
          venue: 0,
        },
      }),
    ).toMatchObject({ kind: 'rebalance', mandateId: 1, side: 'buy', s0Bps: -195, time: 1797705236 })
    expect(
      decodeEvent({ ...base, contractId: AQUA_POOL, topic: ['update_reserves'], value: [1n, 2n] }),
    ).toMatchObject({ kind: 'reserves', address: AQUA_POOL, reserves: [1n, 2n] })
    expect(
      decodeEvent({
        ...base,
        contractId: SORO_PAIR,
        topic: ['SoroswapPair', 'sync'],
        value: { new_reserve_0: 3n, new_reserve_1: 4n },
      }),
    ).toMatchObject({ kind: 'reserves', reserves: [3n, 4n] })
    expect(decodeEvent({ ...base, contractId: AQUA_POOL, topic: ['trade'], value: [] })).toBeNull()
  })
})

describe('money', () => {
  it('values a buy bounty in quote units and keeps the rest as issuer gain', () => {
    expect(bountyInQuote(receipt)).toBe((1515491n * FAIR) / 10n ** 14n)
    expect(issuerGain(receipt)).toBe(1336273n - bountyInQuote(receipt))
    expect(issuerGain(receipt) > 0n).toBe(true)
  })

  it('resets the daily limit on a new UTC day', () => {
    const day = 20806
    const state = { paused: false, day, spentQuote: 236244991n }
    expect(dailyLeft(mandate, state, day * 86400 + 10)).toBe(5000000000n - 236244991n)
    expect(dailyLeft(mandate, state, (day + 1) * 86400)).toBe(5000000000n)
  })
})

describe('laneHistory', () => {
  const venues: LaneVenue[] = [
    { idx: 0, kind: 'aquarius', address: AQUA_POOL, feeBps: 30, tokenOrder: [USDC, TBRL] },
  ]

  it('prices each reserve update against the real rate and ends on the live read', () => {
    const status: VenueStatus = {
      kind: 'aquarius',
      address: AQUA_POOL,
      fair: FAIR,
      spot: 0n,
      deviationBps: -77,
      bandBps: 100,
    }
    const history = laneHistory({
      venues,
      coin: TBRL,
      events: [
        {
          kind: 'reserves',
          ledger: 1,
          time: 100,
          address: AQUA_POOL,
          reserves: [20000000000n, 113409703575n],
        },
      ],
      statuses: [status],
      now: 200,
    })
    expect(history.get(AQUA_POOL)).toEqual([
      { time: 100, value: deviationBps(20000000000n, 113409703575n, FAIR) },
      { time: 200, value: -77 },
    ])
  })
})

describe('rules shown on the page', () => {
  it('widens the band from Friday 21:00 to Sunday 23:00 UTC', () => {
    expect(bandAt(mandate, Date.parse('2026-12-19T12:00:00Z') / 1000)).toBe(100)
    expect(bandAt(mandate, Date.parse('2026-12-18T20:59:59Z') / 1000)).toBe(50)
    expect(bandAt(mandate, Date.parse('2026-12-20T23:00:00Z') / 1000)).toBe(50)
  })

  it('says whether keepers will act', () => {
    const status: VenueStatus = {
      kind: 'aquarius',
      address: AQUA_POOL,
      fair: FAIR,
      spot: 0n,
      deviationBps: -180,
      bandBps: 100,
    }
    expect(poolState(status, false)).toBe('off-peg')
    expect(poolState(status, true)).toBe('paused')
    expect(poolState({ ...status, deviationBps: -63 }, false)).toBe('on-peg')
  })

  it('maps oracle refusals to a reason and leaves other errors alone', () => {
    expect(haltReason(1208)).toBe('stale-oracle')
    expect(haltReason(1213)).toBeNull()
    expect(haltReason(undefined)).toBeNull()
  })
})
