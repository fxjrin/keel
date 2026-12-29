import { scValToNative, xdr } from '@stellar/stellar-sdk'
import { describe, expect, it } from 'vitest'
import {
  decodeMandate,
  decodeReceipt,
  decodeState,
  decodeStatus,
  rebalanceArgs,
} from '../src/keel.js'
import {
  AQUA,
  KEEPER,
  PAIR,
  TBRL,
  TREASURY,
  USDC,
  i128,
  mandateScVal,
  struct,
  u32,
  u64,
  venue,
} from './scval.js'

describe('decoders', () => {
  it('read status() for both venue kinds', () => {
    const entry = (tag: string, address: string, dev: bigint) =>
      struct({
        venue: venue(tag, address),
        fair: i128(17_635_175_271_188n),
        spot: i128(17_317_742_116_307n),
        deviation_bps: i128(dev),
        band_bps: u32(50),
        reserve_coin: i128(113_409_703_575n),
        reserve_quote: i128(19_640_000_000n),
      })
    const decoded = decodeStatus(
      xdr.ScVal.scvVec([entry('Soroswap', PAIR, -180n), entry('AquariusCp', AQUA, 12n)]),
    )
    expect(decoded).toEqual([
      {
        venue: { kind: 'soroswap', address: PAIR },
        fair: 17_635_175_271_188n,
        spot: 17_317_742_116_307n,
        deviationBps: -180n,
        bandBps: 50n,
        reserves: { coin: 113_409_703_575n, quote: 19_640_000_000n },
      },
      expect.objectContaining({ venue: { kind: 'aquarius', address: AQUA }, deviationBps: 12n }),
    ])
  })

  it('read the mandate terms, the state and the receipt', () => {
    const mandate = mandateScVal([venue('Soroswap', PAIR)])
    expect(decodeMandate(mandate)).toEqual({
      treasury: TREASURY,
      coin: TBRL,
      quote: USDC,
      bandBps: 50,
      terms: {
        maxTradeQuote: 500n,
        dailyCapQuote: 2_000n,
        keeperShareBps: 1_000n,
        keeperCapQuote: 5n,
      },
    })
    expect(
      decodeState(
        struct({ paused: xdr.ScVal.scvBool(true), day: u64(20_805n), spent_quote: i128(7n) }),
      ),
    ).toEqual({ paused: true, day: 20_805n, spentQuote: 7n })
    const receipt = struct({
      amount_in: i128(1n),
      amount_out: i128(2n),
      fair: i128(3n),
      s0_bps: i128(-180n),
      s1_bps: i128(-30n),
      edge: i128(4n),
      bounty: i128(5n),
    })
    expect(decodeReceipt(receipt)).toEqual({
      amountIn: 1n,
      amountOut: 2n,
      fair: 3n,
      s0Bps: -180n,
      s1Bps: -30n,
      edge: 4n,
      bounty: 5n,
    })
  })

  it('reject values of the wrong shape', () => {
    expect(() => decodeStatus(u32(1))).toThrow(/not a list/)
    expect(() =>
      decodeState(struct({ paused: u32(1), day: u64(1n), spent_quote: i128(0n) })),
    ).toThrow(/paused/)
    expect(() => decodeStatus(xdr.ScVal.scvVec([struct({ venue: venue('Curve', PAIR) })]))).toThrow(
      /unknown venue/,
    )
  })
})

describe('rebalanceArgs', () => {
  it('encodes keeper, id, venue index, side as a u32 and both amounts as i128', () => {
    const args = rebalanceArgs({
      keel: PAIR,
      keeper: KEEPER,
      id: 2,
      venueIdx: 1,
      side: 'sell',
      amountIn: 1_071_024_900n,
      minOut: 190_658_170n,
    })
    expect(args.map((a) => a.type)).toEqual([
      'scvAddress',
      'scvU32',
      'scvU32',
      'scvU32',
      'scvI128',
      'scvI128',
    ])
    expect(args.map((a) => scValToNative(a) as unknown)).toEqual([
      KEEPER,
      2,
      1,
      1,
      1_071_024_900n,
      190_658_170n,
    ])
    const buy = rebalanceArgs({
      keel: PAIR,
      keeper: KEEPER,
      id: 2,
      venueIdx: 0,
      side: 'buy',
      amountIn: 1n,
      minOut: 1n,
    })
    expect(scValToNative(buy[3] ?? u32(9))).toBe(0)
  })
})
