import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk'

export const addr = (value: string): xdr.ScVal => new Address(value).toScVal()
export const addrs = (values: readonly string[]): xdr.ScVal => xdr.ScVal.scvVec(values.map(addr))
export const i128 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: 'i128' })
export const u128 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: 'u128' })
export const u128s = (values: readonly bigint[]): xdr.ScVal => xdr.ScVal.scvVec(values.map(u128))
export const u32 = (value: number): xdr.ScVal => nativeToScVal(value, { type: 'u32' })
export const u64 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: 'u64' })
export const bytes = (hex: string): xdr.ScVal => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'))
export const sym = (value: string): xdr.ScVal => xdr.ScVal.scvSymbol(value)
export const optionU32 = (value: number | undefined): xdr.ScVal =>
  value === undefined ? xdr.ScVal.scvVoid() : u32(value)

/** A contracttype struct: a map keyed by field name, sorted the way the host requires. */
export const struct = (fields: Readonly<Record<string, xdr.ScVal>>): xdr.ScVal =>
  xdr.ScVal.scvMap(
    Object.entries(fields)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, val]) => new xdr.ScMapEntry({ key: sym(name), val })),
  )

/** A contracttype enum variant, with its tuple fields when it has any. */
export const variant = (name: string, ...fields: xdr.ScVal[]): xdr.ScVal =>
  xdr.ScVal.scvVec([sym(name), ...fields])
