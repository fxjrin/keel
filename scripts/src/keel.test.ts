import { scValToNative, type xdr } from '@stellar/stellar-sdk'
import { describe, expect, it } from 'vitest'
import { type Mandate, contractErrorCode, errorName, mandateScVal, rebalanceArgs } from './keel.js'
import type { LaneVenue } from './lanes.js'
import { assertSandwichSafe } from './mandates.js'

const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA'
const EURC = 'CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ'
const FX = 'CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W'
const CEX = 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63'
const POOL = 'CCX7WC4S6KDBSRGVIFZN5VCZPPNIU5L5MMSHZPSAM3H6YQMRWOJCAI2P'
const TREASURY = 'GAKYM4OTHE2H6CEYSTPTWGAAAFFGLVRADBR6QYU4UM5IGLGTXRHT5O4A'

const MANDATE: Mandate = {
  treasury: TREASURY,
  coin: EURC,
  quote: USDC,
  fxFeed: { oracle: FX, symbol: 'EUR' },
  quoteFeed: { oracle: CEX, symbol: 'USDC' },
  crossFeed: { oracle: CEX, symbol: 'EURC' },
  maxAgeS: 900n,
  maxSourceGapBps: 75,
  quoteDepegBps: undefined,
  bandBps: 50,
  weekendBandBps: 100,
  maxTradeQuote: 5_000_000n,
  dailyCapQuote: 20_000_000n,
  keeperShareBps: 1_000,
  keeperCapQuote: 100_000n,
  venues: [{ kind: 'aquarius', address: POOL }],
}

const mapKeys = (value: xdr.ScVal): string[] => {
  if (value.type !== 'scvMap') throw new Error('expected a map')
  return (value.map ?? []).map((entry) => String(scValToNative(entry.key)))
}

describe('mandateScVal', () => {
  it('encodes the struct as a map with byte-sorted field names', () => {
    const keys = mapKeys(mandateScVal(MANDATE))
    expect(keys).toEqual([...keys].sort())
    expect(keys).toContain('quote_depeg_bps')
    expect(keys).toHaveLength(16)
  })

  it('encodes enums as vectors and an absent option as void', () => {
    const native = scValToNative(mandateScVal(MANDATE)) as Record<string, unknown>
    expect(native.cross_feed).toEqual(['On', { oracle: CEX, symbol: 'EURC' }])
    expect(native.venues).toEqual([['AquariusCp', POOL]])
    expect(native.quote_depeg_bps).toBeNull()
    const off = scValToNative(mandateScVal({ ...MANDATE, crossFeed: undefined, quoteDepegBps: 50 }))
    expect((off as Record<string, unknown>).cross_feed).toEqual(['Off'])
    expect((off as Record<string, unknown>).quote_depeg_bps).toBe(50)
  })
})

describe('rebalanceArgs', () => {
  it('passes the side as the contract enum discriminant', () => {
    const call = { keeper: TREASURY, id: 1, venueIdx: 0, amountIn: 10n, minOut: 9n }
    expect(scValToNative(rebalanceArgs({ ...call, side: 'buy' })[3] as xdr.ScVal)).toBe(0)
    expect(scValToNative(rebalanceArgs({ ...call, side: 'sell' })[3] as xdr.ScVal)).toBe(1)
  })
})

describe('contract errors', () => {
  it('reads the code from a host error and names it', () => {
    const message = 'HostError: Error(Contract, #1213)\n\nEvent log (newest first):'
    expect(contractErrorCode(message)).toBe(1213)
    expect(errorName(1213)).toBe('WrongSide')
    expect(errorName(2006)).toBe('contract error #2006')
    expect(contractErrorCode('HostError: Error(Auth, InvalidAction)')).toBeUndefined()
  })
})

describe('assertSandwichSafe', () => {
  const venue = (feeBps: bigint): LaneVenue => ({
    kind: 'aquarius',
    address: POOL,
    feeBps,
    poolIndex: undefined,
    tokens: [USDC, EURC],
  })

  it('accepts share * weekend band up to the pool fee and rejects more', () => {
    const terms = { ...MANDATE, keeperShareBps: 1_000, weekendBandBps: 100 }
    expect(() => assertSandwichSafe(terms, [venue(10n)])).not.toThrow()
    expect(() => assertSandwichSafe({ ...terms, keeperShareBps: 2_000 }, [venue(10n)])).toThrow()
    expect(() =>
      assertSandwichSafe({ ...terms, keeperShareBps: 2_000 }, [venue(30n)]),
    ).not.toThrow()
  })
})
