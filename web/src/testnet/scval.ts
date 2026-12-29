import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk'

export const addr = (value: string): xdr.ScVal => new Address(value).toScVal()
export const sym = (value: string): xdr.ScVal => nativeToScVal(value, { type: 'symbol' })
export const u32 = (value: number): xdr.ScVal => nativeToScVal(value, { type: 'u32' })
export const u64 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: 'u64' })
export const i128 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: 'i128' })
export const u128 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: 'u128' })
export const list = (values: readonly xdr.ScVal[]): xdr.ScVal => xdr.ScVal.scvVec([...values])
export const variant = (tag: string, ...values: xdr.ScVal[]): xdr.ScVal =>
  list([sym(tag), ...values])

/** A contract struct: a map whose keys are symbols in sorted order. */
export const struct = (fields: Readonly<Record<string, xdr.ScVal>>): xdr.ScVal =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((key) => new xdr.ScMapEntry({ key: sym(key), val: fields[key]! })),
  )
