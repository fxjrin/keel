import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { type CpModel, swapExactIn } from '../src/cp.js'
import type { StoredEvent } from '../src/events.js'
import {
  type MandateRules,
  bandPrices,
  bountyOf,
  edgeOf,
  fairBounds,
  position,
  sizeRebalance,
} from '../src/mandate.js'
import { PRICE_SCALE, deviationBps, spotPrice } from '../src/math.js'
import type { VenueLayout } from '../src/reads.js'
import { replayVenue } from '../src/replay.js'
import { type ReplayReader, replayReader } from '../src/replay-files.js'
import { reservePath } from '../src/reserve-path.js'
import { stablePrice, stableSwapOut } from '../src/stable.js'
import { parseReserveUpdates } from '../src/trades.js'
import { TOKENS, VENUES } from '../src/venues.js'

const fixture = (name: string): StoredEvent[] =>
  readFileSync(join(import.meta.dirname, 'fixtures', `${name}.jsonl`), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as StoredEvent)

const venue = (id: string) => {
  const found = VENUES.find((v) => v.id === id)
  if (!found) throw new Error(`no venue ${id}`)
  return found
}

const { NGNC, USDC, EURC, SUSD } = TOKENS
const P = PRICE_SCALE

// Token order and fees as get_tokens, get_fee_fraction and get_protocol_fee_fraction report them.
const NGNC_USDC_AQUA: VenueLayout = {
  tokens: [NGNC.contract, USDC.contract],
  feeBps: 10,
  protocolShareBps: 5_000,
}
const USDC_EURC_AQUA: VenueLayout = {
  tokens: [USDC.contract, EURC.contract],
  feeBps: 30,
  protocolShareBps: 5_000,
}
const NGNC_USDC_SOROSWAP: VenueLayout = {
  tokens: [NGNC.contract, USDC.contract],
  feeBps: 30,
  protocolShareBps: 0,
}

const ngncEpisode = fixture('replay-aqua-ngnc-usdc') // 2026-12-17 11:34 to 21:02 UTC, a Thursday
const eurcWithdrawal = fixture('replay-aqua-usdc-eurc') // includes a withdraw_liquidity
const soroswapNgnc = fixture('replay-soroswap-ngnc-usdc')
const oracle = fixture('replay-oracle-2026-12-17') // FX and CEX rounds 15:35 to 15:50 UTC

// Aquarius NGNC/USDC reserves left by the 15:43:43 trade (-1.6 bps from fair) and by the 15:43:48
// trade (-232 bps), from update_reserves in the backfill.
const INSIDE_BAND = [105_098_467_384n, 76_186_003n]
const OUTSIDE_BAND = [106_333_064_736n, 75_301_871n]
const OFF_FAIR_TX = '72502fd8'

const RULES: MandateRules = {
  bandBps: 50,
  weekendBandBps: 100,
  maxTradeQuote: 1_000_000_000n,
  dailyCapQuote: 4_000_000_000n,
  keeperShareBps: 1_000,
  keeperCapQuote: 10_000_000n,
  maxAgeS: 900,
  quoteDepegBps: 50,
  maxSourceGapBps: null,
}

const reportedReserves = (layout: VenueLayout, events: readonly StoredEvent[], coin: string) => {
  const coinIndex = layout.tokens.indexOf(coin)
  return parseReserveUpdates('aquarius-cp', events).map((u) => ({
    coin: u.reserves[coinIndex],
    quote: u.reserves[1 - coinIndex],
  }))
}

describe('reservePath', () => {
  it('reproduces every Aquarius update_reserves exactly from the recorded swaps', () => {
    const path = reservePath(venue('aqua-ngnc-usdc'), NGNC_USDC_AQUA, ngncEpisode)
    expect(path.steps).toHaveLength(13)
    expect(path.steps.map((s) => s.after)).toEqual(
      reportedReserves(NGNC_USDC_AQUA, ngncEpisode, NGNC.contract),
    )
    for (const step of path.steps) {
      expect(step.kind).toBe('swap')
      expect(step.expected).toEqual(step.after)
    }
    // Two swaps in ledger 66043187: the second starts from the reserves the first one left.
    expect(path.steps[1]!.before).toEqual(path.steps[0]!.after)
    expect(path.steps[0]!.ledger).toBe(path.steps[1]!.ledger)
  })

  it('carries a liquidity withdrawal as a reported step and keeps the swaps around it exact', () => {
    const path = reservePath(venue('aqua-usdc-eurc'), USDC_EURC_AQUA, eurcWithdrawal)
    expect(path.steps.map((s) => s.kind)).toEqual(['swap', 'liquidity', 'swap', 'swap'])
    expect(path.steps.map((s) => s.after)).toEqual(
      reportedReserves(USDC_EURC_AQUA, eurcWithdrawal, EURC.contract),
    )
    const [, withdrawal, next] = path.steps
    expect(withdrawal!.expected).toBeNull()
    expect(next!.before).toEqual(withdrawal!.after)
    for (const step of path.steps.filter((s) => s.kind === 'swap')) {
      expect(step.expected).toEqual(step.after)
    }
  })

  it('reproduces every Soroswap sync from the swap amounts', () => {
    const path = reservePath(venue('soroswap-ngnc-usdc'), NGNC_USDC_SOROSWAP, soroswapNgnc)
    expect(path.steps).toHaveLength(11)
    for (const step of path.steps) expect(step.expected).toEqual(step.after)
  })
})

describe('replayVenue', () => {
  const base = {
    venue: venue('aqua-ngnc-usdc'),
    layout: NGNC_USDC_AQUA,
    oracle,
    rules: RULES,
    bucketSeconds: 60,
  }

  it('does nothing when no exogenous trade moves a pool that is inside the band', () => {
    const result = replayVenue({ ...base, events: [], start: INSIDE_BAND })
    expect(result.keel.interventions).toBe(0)
    expect(result.interventions).toEqual([])
    expect(result.observed.hours_outside_band).toBe(0)
    expect(result.kept.hours_outside_band).toBe(0)
    expect(result.series.length).toBeGreaterThan(2)
    for (const point of result.series) expect(point.kept_bps).toBe(point.observed_bps)
  })

  it('answers a single off-fair trade with one buy that lands inside the band', () => {
    const events = ngncEpisode.filter((e) => e.txHash.startsWith(OFF_FAIR_TX))
    expect(events).toHaveLength(2)
    const result = replayVenue({ ...base, events, start: INSIDE_BAND })
    expect(result.keel.interventions).toBe(1)
    const [act] = result.interventions
    expect(act).toMatchObject({ side: 'buy', trigger: 'trade', t: '2026-12-17T15:43:48Z' })
    expect(act!.s0_bps).toBeLessThan(-200)
    // The keeper aims the marginal price, fee included, at fair: one 0.10% fee below it.
    expect(act!.s1_bps).toBeGreaterThan(-12)
    expect(act!.s1_bps).toBeLessThan(-8)
    expect(result.observed.hours_outside_band).toBeGreaterThan(0)
    expect(result.kept.hours_outside_band).toBe(0)
    expect(result.observed.hours_actionable).toBeGreaterThan(0)
    expect(result.kept.hours_actionable).toBe(0)
    expect(result.keel.edge_usd).toBeGreaterThan(0)
  })

  it('repairs a pool that starts outside the band once, at the first fair price, with no trades', () => {
    const result = replayVenue({ ...base, events: [], start: OUTSIDE_BAND })
    expect(result.keel.interventions).toBe(1)
    expect(result.interventions[0]).toMatchObject({ trigger: 'start', t: result.window.start })
    expect(result.kept.hours_outside_band).toBe(0)
    expect(result.observed.hours_outside_band).toBeCloseTo(result.window.hours, 6)
  })

  it('records receipts that match the contract edge, bounty and execution rules', () => {
    const result = replayVenue({ ...base, events: ngncEpisode })
    expect(result.interventions.length).toBeGreaterThan(0)
    for (const act of result.interventions) {
      const fair = { lo: BigInt(act.raw.fair_lo), hi: BigInt(act.raw.fair_hi) }
      const amountIn = BigInt(act.raw.amount_in)
      const amountOut = BigInt(act.raw.amount_out)
      const edge = edgeOf(act.side, amountIn, amountOut, fair)
      expect(BigInt(act.raw.edge)).toBe(edge)
      expect(edge).toBeGreaterThanOrEqual(0n)
      const bounty = bountyOf(act.side, edge, fair, RULES)
      expect(BigInt(act.raw.bounty_quote)).toBe(bounty.quote)
      expect(BigInt(act.raw.bounty_paid)).toBe(bounty.paid)
      const band = bandPrices(fair, act.band_bps)
      if (act.side === 'buy') expect(amountIn * P).toBeLessThanOrEqual(band.lower * amountOut)
      else expect(amountOut * P).toBeGreaterThanOrEqual(band.upper * amountIn)
    }
  })

  it('stops acting once the oracle is older than max_age_s', () => {
    // The fixture's last rounds are from 15:50 UTC; the trades at 21:02 meet a stale oracle.
    const result = replayVenue({ ...base, events: ngncEpisode })
    const late = result.interventions.filter((a) => a.t >= '2026-12-17T21:00:00Z')
    expect(late).toEqual([])
    expect(result.keel.blocked.stale_oracle).toBeGreaterThan(0)
  })
})

describe('edge and bounty', () => {
  const fair = { lo: 107_000_000_000_000n, hi: 107_000_000_000_001n }
  const rules = { ...RULES, keeperShareBps: 2_000, keeperCapQuote: 10_000n }

  it('values a buy at floor(out * F_lo / P) minus the quote paid', () => {
    // Paid 1.0 quote for 0.95 coin at fair 1.07: 1.0165 of value, 0.0165 of edge.
    expect(edgeOf('buy', 10_000_000n, 9_500_000n, fair)).toBe(165_000n)
  })

  it('values a sell at the quote received minus ceil(in * F_hi / P)', () => {
    expect(edgeOf('sell', 10_000_000n, 10_800_000n, fair)).toBe(10_800_000n - 10_700_001n)
  })

  it('pays min(floor(edge * share), cap) in the asset received', () => {
    // 20% of 165_000 is 33_000, capped at 10_000 quote, paid as floor(10_000 * P / F_hi) coin.
    expect(bountyOf('buy', 165_000n, fair, rules)).toEqual({ quote: 10_000n, paid: 9_345n })
    expect(bountyOf('sell', 49_999n, fair, rules)).toEqual({ quote: 9_999n, paid: 9_999n })
    expect(bountyOf('sell', 0n, fair, rules)).toEqual({ quote: 0n, paid: 0n })
  })

  it('rounds the fair price down for buys and up for sells, and the band outward', () => {
    expect(fairBounds(72_585_253_157n, 100_038_875_474_580n)).toEqual({
      lo: 72_557_046_260n,
      hi: 72_557_046_261n,
    })
    expect(bandPrices({ lo: 107n * P, hi: 107n * P }, 50)).toEqual({
      lower: 10_646_500_000_000_000n,
      upper: 10_753_500_000_000_000n,
    })
  })
})

describe('sizeRebalance', () => {
  const model: CpModel = { kind: 'aquarius-cp', feeBps: 10, protocolShareBps: 5_000 }
  // Aquarius NGNC/USDC at -1,084 bps, with the Reflector prices read alongside.
  const reserves = { coin: 111_260_106_577n, quote: 71_975_928n }
  const fair = fairBounds(72_585_253_157n, 100_038_875_474_580n)
  const band = bandPrices(fair, 50)

  it('lands the NGNC pool one fee below fair with a buy the contract accepts', () => {
    const sizing = sizeRebalance(model, reserves, fair, band, 1_000_000_000n)
    expect(sizing?.side).toBe('buy')
    const swap = swapExactIn(model, reserves, false, sizing!.amountIn)
    const after = spotPrice(swap.after.coin, swap.after.quote, 7, 7)
    expect(deviationBps(after, fair.lo)).toBeCloseTo(-10, 0)
    expect(swap.after.quote * P).toBeLessThanOrEqual(fair.lo * swap.after.coin)
    expect(sizing!.amountIn * P).toBeLessThanOrEqual(band.lower * swap.amountOut)
  })

  it('clips the buy to the trade budget', () => {
    const sizing = sizeRebalance(model, reserves, fair, band, 1_000_000n)
    expect(sizing).toMatchObject({ side: 'buy', amountIn: 1_000_000n, limitedBy: 'budget' })
  })

  it('finds no size inside band plus fee, where any buy would execute worse than the band', () => {
    // 55 bps below fair: outside the 50 bps band, but the 0.10% fee puts every buy above L.
    const quote = (reserves.coin * fair.lo * 9_945n) / (10_000n * P)
    const near = { coin: reserves.coin, quote }
    expect(position(near, band)).toBe('below')
    expect(sizeRebalance(model, near, fair, band, 1_000_000_000n)).toBeNull()
  })
})

describe('stable pool price', () => {
  const stable = fixture('aquarius-usdc-susd-eurc-stable')
  const [, before, trade] = stable
  const reserves = (before!.data as string[]).map((v) => BigInt(v))
  const [amountIn, amountOut] = (trade!.data as string[]).map((v) => BigInt(v))

  it('reproduces a recorded sUSD to USDC swap to within a few stroops', () => {
    const sUsd = 1
    const usdc = 0
    expect(trade!.topics[1]).toBe(SUSD.contract)
    const out = stableSwapOut(reserves, 6_750n, 1, sUsd, usdc, amountIn!)
    expect(Number(out - amountOut!)).toBeLessThanOrEqual(10)
    expect(Number(amountOut! - out)).toBeLessThanOrEqual(10)
  })

  it('prices sUSD a little under one USDC at these reserves', () => {
    const price = stablePrice(reserves, 6_750n, 1, 0)
    expect(price).toBeGreaterThan(0.98)
    expect(price).toBeLessThan(1)
  })
})

describe('replay routes', () => {
  const sampler = { latest: () => undefined, series: () => undefined }
  const reader: ReplayReader = {
    summary: async () => ({ venues: [] }),
    venue: async (id) => (id === 'aqua-ngnc-usdc' ? { venue: id } : undefined),
  }
  const app = createApp({ sampler, allowedOrigins: ['http://localhost:5173'], replay: reader })

  it('serves the summary and one venue, and 404s an unknown venue', async () => {
    expect(await (await app.request('/replay')).json()).toEqual({ venues: [] })
    expect(await (await app.request('/replay/aqua-ngnc-usdc')).json()).toEqual({
      venue: 'aqua-ngnc-usdc',
    })
    expect((await app.request('/replay/nope')).status).toBe(404)
  })

  it('answers 404 when no replay has been generated', async () => {
    const bare = createApp({ sampler, allowedOrigins: [] })
    expect((await bare.request('/replay')).status).toBe(404)
  })

  it('never maps an unknown id to a file path', async () => {
    expect(await replayReader('/nonexistent').venue('../summary')).toBeUndefined()
  })
})
