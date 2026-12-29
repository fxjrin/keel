import { Address, scValToNative, xdr } from '@stellar/stellar-sdk'

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** Converts scValToNative output into plain JSON: integers become decimal strings, bytes hex. */
export function toJson(value: unknown): Json {
  if (value === null || value === undefined) return null
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') {
    return value
  }
  if (value instanceof Uint8Array) return Buffer.from(value).toString('hex')
  if (value instanceof Address) return value.toString()
  if (Array.isArray(value)) return value.map(toJson)
  if (value instanceof Map) {
    return Object.fromEntries([...value.entries()].map(([k, v]) => [String(k), toJson(v)]))
  }
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJson(v)]))
  }
  return String(value)
}

export function scValToJson(value: xdr.ScVal): Json {
  return toJson(scValToNative(value))
}

export function base64ToJson(value: string): Json {
  return scValToJson(xdr.ScVal.fromXDR(value, 'base64'))
}
