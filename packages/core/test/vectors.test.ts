import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { activeBandBps, bandPrices, deviationBps, fairPrice, isWeekend } from '../src/price.js'
import { planRebalance } from '../src/sizing.js'
import { type VenueModel, amountOut, trade } from '../src/venue.js'

type VenueJson = { kind: 'soroswap' } | { kind: 'aquarius'; feeBps: number }

interface RebalanceVector {
  name: string
  input: {
    venue: VenueJson
    fxPrice: string
    quotePrice: string
    reserveCoin: string
    reserveQuote: string
    bandBps: number
    weekendBandBps: number
    timestamp: number
    maxTradeQuote: string
    dailyCapQuote: string
    keeperShareBps: number
    keeperCapQuote: string
    spentToday: string
    available: string | null
  }
  expected: Record<string, string | number | null>
}

interface Vectors {
  fair: { fxPrice: string; quotePrice: string; lo: string; hi: string }[]
  deviation: { reserveCoin: string; reserveQuote: string; fair: string; bps: string }[]
  weekend: { timestamp: number; weekend: boolean }[]
  swap: {
    venue: VenueJson
    reserveIn: string
    reserveOut: string
    amountIn: string
    amountOut: string
    reserveInAfter: string
    reserveOutAfter: string
  }[]
  rebalance: RebalanceVector[]
}

const vectors = JSON.parse(
  readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'),
) as Vectors

const venueOf = (v: VenueJson): VenueModel =>
  v.kind === 'soroswap' ? v : { kind: 'aquarius', feeBps: BigInt(v.feeBps) }
const s = (value: bigint): string => value.toString()

describe('shared vectors', () => {
  it.each(vectors.fair)('fair price $fxPrice / $quotePrice', (v) => {
    const fair = fairPrice(BigInt(v.fxPrice), BigInt(v.quotePrice))
    expect([s(fair.lo), s(fair.hi)]).toEqual([v.lo, v.hi])
  })

  it.each(vectors.deviation)('deviation of $reserveQuote / $reserveCoin', (v) => {
    const reserves = { coin: BigInt(v.reserveCoin), quote: BigInt(v.reserveQuote) }
    expect(s(deviationBps(reserves, BigInt(v.fair)))).toBe(v.bps)
  })

  it.each(vectors.weekend)('weekend at $timestamp', (v) => {
    expect(isWeekend(v.timestamp)).toBe(v.weekend)
  })

  it.each(vectors.swap)('swap $amountIn on $venue.kind', (v) => {
    const venue = venueOf(v.venue)
    const [reserveIn, reserveOut] = [BigInt(v.reserveIn), BigInt(v.reserveOut)]
    const amountIn = BigInt(v.amountIn)
    const { after } = trade(venue, { coin: reserveOut, quote: reserveIn }, 'buy', amountIn)
    expect(s(amountOut(venue, reserveIn, reserveOut, amountIn))).toBe(v.amountOut)
    expect([s(after.quote), s(after.coin)]).toEqual([v.reserveInAfter, v.reserveOutAfter])
  })

  it.each(vectors.rebalance)('rebalance: $name', ({ input, expected }) => {
    const fair = fairPrice(BigInt(input.fxPrice), BigInt(input.quotePrice))
    const bandBps = activeBandBps(
      input.timestamp,
      BigInt(input.bandBps),
      BigInt(input.weekendBandBps),
    )
    const reserves = { coin: BigInt(input.reserveCoin), quote: BigInt(input.reserveQuote) }
    const band = bandPrices(fair, bandBps)
    const plan = planRebalance({
      venue: venueOf(input.venue),
      reserves,
      fair,
      bandBps,
      terms: {
        maxTradeQuote: BigInt(input.maxTradeQuote),
        dailyCapQuote: BigInt(input.dailyCapQuote),
        keeperShareBps: BigInt(input.keeperShareBps),
        keeperCapQuote: BigInt(input.keeperCapQuote),
      },
      spentToday: BigInt(input.spentToday),
      ...(input.available === null ? {} : { available: BigInt(input.available) }),
    })
    const common = {
      fairLo: s(fair.lo),
      fairHi: s(fair.hi),
      activeBandBps: Number(bandBps),
      buyLimit: s(band.buyLimit),
      sellLimit: s(band.sellLimit),
      s0Bps: s(deviationBps(reserves, fair.lo)),
    }
    const actual =
      plan.kind === 'skip'
        ? {
            ...common,
            action: 'skip',
            reason: plan.reason,
            side: 'side' in plan ? plan.side : null,
          }
        : {
            ...common,
            action: plan.side,
            limit: plan.limit,
            amountIn: s(plan.amountIn),
            amountOut: s(plan.amountOut),
            notional: s(plan.notional),
            reserveCoinAfter: s(plan.after.coin),
            reserveQuoteAfter: s(plan.after.quote),
            s1Bps: s(plan.s1Bps),
            edge: s(plan.edge),
            bountyQuote: s(plan.bountyQuote),
            bounty: s(plan.bounty),
          }
    expect(actual).toEqual(expected)
  })
})
