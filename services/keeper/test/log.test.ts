import { describe, expect, it } from 'vitest'
import type { TradePlan } from '@keel/core'
import type { VenueStatus } from '../src/keel.js'
import { type LineContext, decisionLine, errorName, tradeLine } from '../src/log.js'

const status: VenueStatus = {
  venue: { kind: 'aquarius', address: 'CDQXWUG2J44RHJIUVOLEFRCNMGVUA2HTLHJIDHVBFLXWPJ4K3WPID6GN' },
  fair: 17_635_175_271_188n,
  spot: 17_317_742_116_307n,
  deviationBps: -180n,
  bandBps: 50n,
  reserves: { coin: 113_409_703_575n, quote: 19_640_000_000n },
}

const ctx: LineContext = {
  at: new Date('2026-12-20T03:00:00Z'),
  ledger: 6_340_000,
  mandateId: 2,
  labels: { coin: 'tBRL', quote: 'USDC' },
}

const plan: TradePlan = {
  kind: 'trade',
  side: 'buy',
  limit: 'fair',
  amountIn: 149_656_009n,
  minOut: 855_088_642n,
  amountOut: 855_088_642n,
  fair: 17_635_175_271_188n,
  s0Bps: -180n,
  s1Bps: -30n,
  notional: 149_656_009n,
  after: { coin: 1n, quote: 1n },
  edge: 1_140_371n,
  bountyQuote: 114_037n,
  bounty: 646_645n,
}

const head =
  '2026-12-20T03:00:00.000Z ledger=6340000 mandate=2 venue=1:aquarius:CDQXW dev=-180bps band=50bps'

describe('decisionLine', () => {
  it('says why nothing was sent', () => {
    expect(decisionLine(ctx, { kind: 'inside', venueIdx: 1, status })).toBe(`${head} inside band`)
    expect(
      decisionLine(ctx, { kind: 'wait', venueIdx: 1, status, side: 'buy', readyAt: 6_340_003 }),
    ).toBe(`${head} buy outside band, acting from ledger 6340003`)
    expect(
      decisionLine(ctx, { kind: 'skip', venueIdx: 1, status, side: 'buy', reason: 'daily-cap' }),
    ).toBe(`${head} buy skipped: daily-cap leaves no size`)
  })
})

describe('tradeLine', () => {
  const decision = { kind: 'trade' as const, venueIdx: 1, status, plan }
  const body =
    'buy size=14.9656009 USDC out=85.5088642 tBRL edge=0.1140371 USDC bounty=0.0646645 tBRL s1=-30bps limit=fair'

  it('prints venue, deviation, size, edge, bounty and the tx hash of a landed rebalance', () => {
    const receipt = { ...plan, bounty: 646_646n }
    expect(tradeLine(ctx, decision, { kind: 'landed', hash: 'ab12', receipt })).toBe(
      `${head} ${body.replace('0.0646645', '0.0646646')} tx=ab12`,
    )
  })

  it('reports a lost race in simulation and a failed transaction', () => {
    expect(tradeLine(ctx, decision, { kind: 'refused', error: 'InsideBand' })).toBe(
      `${head} ${body} refused in simulation: InsideBand`,
    )
    expect(tradeLine(ctx, decision, { kind: 'failed', hash: 'cd34', error: 'InsideBand' })).toBe(
      `${head} ${body} tx=cd34 failed: InsideBand`,
    )
  })
})

describe('errorName', () => {
  it('names keel errors, the nested token and pool errors, and falls back to the code', () => {
    expect(errorName(1212, 'x')).toBe('InsideBand')
    expect(errorName(1217, 'x')).toBe('Overshoot')
    expect(errorName(9, 'x')).toBe('AllowanceTooLow')
    expect(errorName(2006, 'x')).toBe('AquariusOutMinNotSatisfied')
    expect(errorName(4242, 'x')).toBe('Error(Contract, #4242)')
    expect(errorName(undefined, 'timed out')).toBe('timed out')
  })
})
