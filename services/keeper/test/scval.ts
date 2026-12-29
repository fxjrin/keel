import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk'

export const PAIR = 'CC4VRRUYO67NUV7SVGQHCKY7P4U3BKHKSSGPOZWHHFKKVZ4TG4XXVUCC'
export const AQUA = 'CDQXWUG2J44RHJIUVOLEFRCNMGVUA2HTLHJIDHVBFLXWPJ4K3WPID6GN'
export const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA'
export const TBRL = 'CDMKH63IQLK3VHFDO455UON4CIEVMRDY6YGSVJTOXHH7F3AT35F7MEL5'
export const TREASURY = 'GAKYM4OTHE2H6CEYSTPTWGAAAFFGLVRADBR6QYU4UM5IGLGTXRHT5O4A'
export const KEEPER = 'GDU4LTQOV6KZWOOTUDHV6PIRM5T7QZ6W2QDXGRGCYVKN4JVC6BOBGQJN'

export const i128 = (v: bigint): xdr.ScVal => nativeToScVal(v, { type: 'i128' })
export const u32 = (v: number): xdr.ScVal => nativeToScVal(v, { type: 'u32' })
export const u64 = (v: bigint): xdr.ScVal => nativeToScVal(v, { type: 'u64' })
export const addr = (v: string): xdr.ScVal => new Address(v).toScVal()
export const sym = (v: string): xdr.ScVal => xdr.ScVal.scvSymbol(v)

/** A contracttype struct, which travels as a map keyed by field name. */
export const struct = (fields: Record<string, xdr.ScVal>): xdr.ScVal =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((key) => new xdr.ScMapEntry({ key: sym(key), val: fields[key] ?? xdr.ScVal.scvVoid() })),
  )

export const venue = (tag: string, address: string): xdr.ScVal =>
  xdr.ScVal.scvVec([sym(tag), addr(address)])

const feed = (symbol: string): xdr.ScVal => struct({ oracle: addr(USDC), symbol: sym(symbol) })

export const mandateScVal = (venues: xdr.ScVal[]): xdr.ScVal =>
  struct({
    treasury: addr(TREASURY),
    coin: addr(TBRL),
    quote: addr(USDC),
    fx_feed: feed('BRL'),
    quote_feed: feed('USDC'),
    cross_feed: xdr.ScVal.scvVec([sym('Off')]),
    max_age_s: u64(900n),
    max_source_gap_bps: u32(75),
    quote_depeg_bps: xdr.ScVal.scvVoid(),
    band_bps: u32(50),
    weekend_band_bps: u32(100),
    max_trade_quote: i128(500n),
    daily_cap_quote: i128(2_000n),
    keeper_share_bps: u32(1_000),
    keeper_cap_quote: i128(5n),
    venues: xdr.ScVal.scvVec(venues),
  })
