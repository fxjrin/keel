import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { type RawEvent, type StoredEvent, cursorLedger, decodeEvent } from '../src/events.js'
import { parseOracleRounds, priceAt } from '../src/oracle.js'
import { historyPoints, tradePoints } from '../src/series.js'
import { parseReserveUpdates, parseTrades, toMarketTrade } from '../src/trades.js'
import { TOKENS, VENUES } from '../src/venues.js'

const fixture = (name: string): StoredEvent[] =>
  readFileSync(join(import.meta.dirname, 'fixtures', `${name}.jsonl`), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as StoredEvent)

const toRaw = (event: StoredEvent): RawEvent => ({
  type: 'contract',
  ledger: event.ledger,
  ledgerClosedAt: event.ledgerClosedAt,
  contractId: event.contractId,
  id: event.id,
  txHash: event.txHash,
  topic: event.xdr.topics,
  value: event.xdr.data,
})

const venue = (id: string) => {
  const found = VENUES.find((v) => v.id === id)
  if (!found) throw new Error(`no venue ${id}`)
  return found
}

const { NGNC, USDC, EURC } = TOKENS
const aquariusNgnc = fixture('aquarius-ngnc-usdc')
const soroswapEurc = fixture('soroswap-usdc-eurc')
const concentrated = fixture('aquarius-usdc-eurc-concentrated')
const stable = fixture('aquarius-usdc-susd-eurc-stable')
const fx = fixture('reflector-fx')
const cex = fixture('reflector-cex')

describe('decodeEvent', () => {
  it('decodes the raw XDR of every captured fixture to the stored topics and data', () => {
    for (const event of [
      ...aquariusNgnc,
      ...soroswapEurc,
      ...concentrated,
      ...stable,
      ...fx,
      ...cex,
    ]) {
      expect(decodeEvent(toRaw(event))).toEqual(event)
    }
  })

  it('turns addresses into strkeys and i128 amounts into decimal strings', () => {
    const [trade] = aquariusNgnc
    expect(trade?.topics).toEqual([
      'trade',
      USDC.contract,
      NGNC.contract,
      'CBQDHNBFBZYE4MKPWBSJOPIYLW4SFSXAXUTSXJN76GNKYVYPCKWC6QUK',
    ])
    expect(trade?.data).toEqual(['288374', '434022452', '145'])
  })
})

describe('cursorLedger', () => {
  it('reads the ledger from the high 32 bits of a paging cursor', () => {
    expect(cursorLedger('0283820393926492159-4294967295')).toBe(66_082_084)
    expect(cursorLedger(aquariusNgnc[0]!.id)).toBe(aquariusNgnc[0]!.ledger)
  })
})

describe('Aquarius constant-product events', () => {
  const tokens = [NGNC.contract, USDC.contract]
  const trades = parseTrades('aquarius-cp', tokens, aquariusNgnc)

  it('pairs each trade with the reserves its transaction left', () => {
    expect(trades).toHaveLength(3)
    expect(trades[0]).toMatchObject({
      tokenIn: USDC.contract,
      tokenOut: NGNC.contract,
      amountIn: 288_374n,
      amountOut: 434_022_452n,
      reservesAfter: [109_610_021_919n, 73_042_538n],
      txHash: '18d4b21672c51c42df76295ecaba50082a624b1bb196c201b47577c0db04bf17',
    })
  })

  it('matches the pool math: fee rounded up on the input, half of it leaving the reserves', () => {
    const [first, second] = trades
    const [ngnc, usdc] = first!.reservesAfter!
    const amountIn = second!.amountIn // NGNC sold into the pool
    const fee = (amountIn * 10n + 9_999n) / 10_000n
    const out = (usdc! * (amountIn - fee)) / (ngnc! + amountIn - fee)
    expect(second!.tokenIn).toBe(NGNC.contract)
    expect(second!.amountOut).toBe(out)
    // The pool keeps the rounded-up half of the fee and reports that half as the third value.
    const removed = fee / 2n
    expect(BigInt((aquariusNgnc[2]!.data as string[])[2]!)).toBe(fee - removed)
    expect(second!.reservesAfter).toEqual([ngnc! + amountIn - removed, usdc! - out])
  })

  it('reads the coin side of each trade', () => {
    expect(toMarketTrade(trades[0]!, NGNC.contract, USDC.contract)).toEqual({
      side: 'buy',
      coinAmount: 434_022_452n,
      quoteAmount: 288_374n,
    })
    expect(toMarketTrade(trades[1]!, NGNC.contract, USDC.contract)?.side).toBe('sell')
    expect(toMarketTrade(trades[0]!, EURC.contract, USDC.contract)).toBeNull()
  })

  it('lists every update_reserves as a reserve update', () => {
    expect(parseReserveUpdates('aquarius-cp', aquariusNgnc).map((u) => u.reserves)).toEqual(
      trades.map((t) => t.reservesAfter),
    )
  })
})

describe('Soroswap pair events', () => {
  const tokens = [USDC.contract, EURC.contract] // token_0, token_1
  const trades = parseTrades('soroswap', tokens, soroswapEurc)

  it('takes the direction from the amounts and the reserves from the sync before the swap', () => {
    expect(trades).toHaveLength(3)
    expect(trades[0]).toMatchObject({
      tokenIn: EURC.contract,
      tokenOut: USDC.contract,
      amountIn: 80_363_796n,
      amountOut: 86_114_568n,
      reservesAfter: [2_713_178_442_896n, 2_524_475_443_464n],
    })
  })

  it('never pays more than the 0.30% constant-product quote from the previous reserves', () => {
    for (const [previous, trade] of [
      [trades[0]!, trades[1]!],
      [trades[1]!, trades[2]!],
    ] as const) {
      const [r0, r1] = previous.reservesAfter!
      const inIsToken0 = trade.tokenIn === tokens[0]
      const [rIn, rOut] = inIsToken0 ? [r0!, r1!] : [r1!, r0!]
      const withFee = trade.amountIn * 997n
      const maxOut = (withFee * rOut) / (rIn * 1000n + withFee)
      expect(trade.amountOut).toBeLessThanOrEqual(maxOut)
      const [n0, n1] = trade.reservesAfter!
      expect(inIsToken0 ? [n0, n1] : [n1, n0]).toEqual([
        rIn + trade.amountIn,
        rOut - trade.amountOut,
      ])
    }
  })
})

describe('Reflector update events', () => {
  const rounds = parseOracleRounds([...fx].reverse())

  it('parses each round with its time in seconds, sorted', () => {
    expect(rounds.map((r) => r.timestamp)).toEqual([1_797_097_500, 1_797_097_800])
    expect(rounds[0]!.prices.get('NGN')).toBe(72_905_053_778n)
    expect(rounds[0]!.prices.size).toBe(24)
  })

  it('answers the latest price at or before a time, and nothing before the first round', () => {
    expect(priceAt(rounds, 'NGN', 1_797_097_799)?.timestamp).toBe(1_797_097_500)
    expect(priceAt(rounds, 'NGN', 1_797_097_800)?.timestamp).toBe(1_797_097_800)
    expect(priceAt(rounds, 'NGN', 1_797_097_499)).toBeNull()
    expect(priceAt(rounds, 'IDR', 1_797_097_800)).toBeNull()
  })
})

describe('series from captured events', () => {
  const book = { fx: parseOracleRounds(fx), cex: parseOracleRounds(cex) }

  it('prices the concentrated pool from the Q64.96 sqrt price in pool_state', () => {
    const conc = venue('aqua-usdc-eurc-conc')
    const [point] = historyPoints(conc, [USDC.contract, EURC.contract], concentrated, book)
    // sqrt_price 76389840968141206193754874059 / 2^96 squared is 0.92963 EURC per USDC.
    expect(point?.spot).toBeCloseTo(1 / 0.929632, 4)
    expect(point?.deviation_bps).toBeLessThan(0)
  })

  it('keeps only coin/quote swaps of a three-token stable pool as trades', () => {
    const stableVenue = venue('aqua-usdc-susd-eurc')
    const tokens = [USDC.contract, TOKENS.SUSD.contract, EURC.contract]
    expect(parseTrades('aquarius-stable', tokens, stable)).toHaveLength(2)
    const trades = tradePoints(stableVenue, tokens, stable, book)
    expect(trades.every((t) => t.spot_after === null)).toBe(true)
  })

  it('values Soroswap trades in USD at the Reflector round in force', () => {
    const pair = venue('soroswap-usdc-eurc')
    const [first] = tradePoints(pair, [USDC.contract, EURC.contract], soroswapEurc, book)
    expect(first?.side).toBe('sell')
    expect(first?.price).toBeCloseTo(86_114_568 / 80_363_796, 10)
    expect(first?.notional_usd).toBeCloseTo(8.6, 1)
  })
})
