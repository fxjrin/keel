import { BPS, PRICE_SCALE as P, simulateRebalance, type MandateTerms } from '@keel/core'
import { describe, expect, it } from 'vitest'
import { type Snapshot, decide, fairFromStatus, triage, venueModel } from '../src/decide.js'
import type { VenueStatus } from '../src/keel.js'

const UNIT = 10_000_000n
// Lane B at setup: Reflector BRL over CEX USDC, as status() reports it (rounded down)
const FAIR = 17_635_175_271_188n
const TBRL = 113_409_703_575n
const PAIR = 'CC4VRRUYO67NUV7SVGQHCKY7P4U3BKHKSSGPOZWHHFKKVZ4TG4XXVUCC'
const AQUA = 'CDQXWUG2J44RHJIUVOLEFRCNMGVUA2HTLHJIDHVBFLXWPJ4K3WPID6GN'
const LEDGER = 6_340_000
const WEDNESDAY_NOON = 1_797_422_400
const TODAY = BigInt(Math.floor(WEDNESDAY_NOON / 86_400))

const status = (kind: 'soroswap' | 'aquarius', address: string, devBps: bigint): VenueStatus => {
  const quote = (TBRL * FAIR * (BPS + devBps)) / BPS / P
  return {
    venue: { kind, address },
    fair: FAIR,
    spot: (quote * P) / TBRL,
    deviationBps: ((quote * P - FAIR * TBRL) * BPS) / (FAIR * TBRL),
    bandBps: 50n,
    reserves: { coin: TBRL, quote },
  }
}

const terms: MandateTerms = {
  maxTradeQuote: 500n * UNIT,
  dailyCapQuote: 2_000n * UNIT,
  keeperShareBps: 1_000n,
  keeperCapQuote: 5n * UNIT,
}

const snapshot = (statuses: VenueStatus[], overrides: Partial<Snapshot> = {}): Snapshot => ({
  mandateId: 2,
  ledger: LEDGER,
  closeTime: WEDNESDAY_NOON,
  mandate: { treasury: 'GTREASURY', coin: 'CTBRL', quote: 'CUSDC', bandBps: 50, terms },
  state: { paused: false, day: TODAY, spentQuote: 0n },
  statuses,
  aquariusFees: new Map([[AQUA, 30n]]),
  ...overrides,
})

describe('triage', () => {
  it('marks venues outside the band ready at once without a delay', () => {
    const snap = snapshot([status('soroswap', PAIR, -180n), status('aquarius', AQUA, 20n)])
    const { triaged, since } = triage(snap, new Map(), 0)
    expect(triaged.map((t) => [t.side, t.readyAt])).toEqual([
      ['buy', LEDGER],
      [undefined, undefined],
    ])
    expect([...since]).toEqual([[0, LEDGER]])
  })

  it('waits the delay from the ledger a venue was first seen outside, and forgets it once inside', () => {
    const outside = snapshot([status('soroswap', PAIR, -180n)])
    const first = triage(outside, new Map(), 3)
    expect(first.triaged[0]?.readyAt).toBe(LEDGER + 3)

    const later = triage({ ...outside, ledger: LEDGER + 2 }, first.since, 3)
    expect(later.triaged[0]?.readyAt).toBe(LEDGER + 3)
    expect(decide({ ...outside, ledger: LEDGER + 2 }, later.triaged, undefined)[0]?.kind).toBe(
      'wait',
    )
    expect(decide({ ...outside, ledger: LEDGER + 3 }, later.triaged, undefined)[0]?.kind).toBe(
      'trade',
    )

    const back = triage(snapshot([status('soroswap', PAIR, -10n)]), later.since, 3)
    expect([...back.since]).toEqual([])
  })
})

describe('decide', () => {
  it('buys the coin on a venue below the band and leaves the other alone', () => {
    const snap = snapshot([status('soroswap', PAIR, -180n), status('aquarius', AQUA, 30n)])
    const { triaged } = triage(snap, new Map(), 0)
    const [pair, aqua] = decide(snap, triaged, { coin: 10n ** 15n, quote: 10n ** 15n })

    expect(aqua).toMatchObject({ kind: 'inside', venueIdx: 1 })
    if (pair?.kind !== 'trade') throw new Error('expected a trade on the Soroswap pair')
    expect(pair.plan).toMatchObject({ side: 'buy', limit: 'fair', s1Bps: -30n })
    expect(pair.plan.amountIn).toBeLessThanOrEqual(terms.maxTradeQuote)
    // the plan passes the contract rules with the conservative fair from status()
    const replay = simulateRebalance({
      venue: { kind: 'soroswap' },
      reserves: pair.status.reserves,
      fair: fairFromStatus(pair.status),
      bandBps: 50n,
      terms,
      spentToday: 0n,
      side: 'buy',
      amountIn: pair.plan.amountIn,
      minOut: pair.plan.minOut,
    })
    expect(replay.ok).toBe(true)
  })

  it('sells the coin above the band on an Aquarius pool, with the pool fee', () => {
    const snap = snapshot([status('aquarius', AQUA, 250n)])
    const { triaged } = triage(snap, new Map(), 0)
    const [only] = decide(snap, triaged, { coin: 10n ** 15n, quote: 10n ** 15n })
    expect(only).toMatchObject({ kind: 'trade', plan: { side: 'sell', s1Bps: 30n } })
  })

  it('shares the per-day cap between venues traded in one pass', () => {
    const tight = { ...terms, maxTradeQuote: 50n * UNIT }
    const snap = snapshot([status('soroswap', PAIR, -900n), status('aquarius', AQUA, -900n)], {
      mandate: { treasury: 'GTREASURY', coin: 'CTBRL', quote: 'CUSDC', bandBps: 50, terms: tight },
      state: { paused: false, day: TODAY, spentQuote: tight.dailyCapQuote - 60n * UNIT },
    })
    const { triaged } = triage(snap, new Map(), 0)
    const [first, second] = decide(snap, triaged, { coin: 10n ** 15n, quote: 10n ** 15n })
    if (first?.kind !== 'trade' || second?.kind !== 'trade') throw new Error('expected two trades')
    expect([first.plan.limit, first.plan.amountIn]).toEqual(['trade-cap', 50n * UNIT])
    expect([second.plan.limit, second.plan.amountIn]).toEqual(['daily-cap', 10n * UNIT])
  })

  it('counts a spend from an earlier UTC day as reset', () => {
    const snap = snapshot([status('soroswap', PAIR, -900n)], {
      state: {
        paused: false,
        day: TODAY - 1n,
        spentQuote: terms.dailyCapQuote,
      },
    })
    const { triaged } = triage(snap, new Map(), 0)
    expect(decide(snap, triaged, undefined)[0]).toMatchObject({ kind: 'trade' })
  })

  it('shares the inventory and skips once the treasury has nothing left to pay', () => {
    const snap = snapshot([status('soroswap', PAIR, -900n), status('aquarius', AQUA, -900n)])
    const { triaged } = triage(snap, new Map(), 0)
    const [first, second] = decide(snap, triaged, { coin: 0n, quote: 30n * UNIT })
    expect(first).toMatchObject({
      kind: 'trade',
      plan: { limit: 'inventory', amountIn: 30n * UNIT },
    })
    expect(second).toMatchObject({ kind: 'skip', side: 'buy', reason: 'inventory' })
  })

  it('skips when the daily cap is already spent today', () => {
    const snap = snapshot([status('soroswap', PAIR, -180n)], {
      state: {
        paused: false,
        day: TODAY,
        spentQuote: terms.dailyCapQuote,
      },
    })
    const { triaged } = triage(snap, new Map(), 0)
    expect(decide(snap, triaged, undefined)).toMatchObject([
      { kind: 'skip', side: 'buy', reason: 'daily-cap' },
    ])
  })

  it('needs the fee of every Aquarius pool it trades', () => {
    expect(() => venueModel({ kind: 'aquarius', address: 'CUNKNOWN' }, new Map())).toThrow(
      /no fee known/,
    )
  })
})
