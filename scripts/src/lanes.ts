import type { CpVenue } from './cp.js'
import { type JsonRecord, type PreviousDeployment, isRecord } from './deployment.js'
import type { FeedRef, VenueRef } from './keel.js'

export type LaneId = 'a' | 'b'

export interface LaneVenue extends VenueRef, CpVenue {
  /** Aquarius pool index on the router; absent for Soroswap. */
  poolIndex: string | undefined
  tokens: readonly [string, string]
}

export interface Lane {
  id: LaneId
  label: string
  coin: string
  quote: string
  fxFeed: FeedRef
  quoteFeed: FeedRef
  crossFeed: FeedRef | undefined
  /** In mandate order: Aquarius first, then Soroswap where the lane trades it. */
  venues: readonly LaneVenue[]
}

function obj(parent: JsonRecord, key: string, where: string): JsonRecord {
  const value = parent[key]
  if (!isRecord(value))
    throw new Error(`deployments/testnet.json has no ${where}.${key}; run setup:testnet`)
  return value
}

function str(parent: JsonRecord, key: string, where: string): string {
  const value = parent[key]
  if (typeof value !== 'string') throw new Error(`deployments/testnet.json has no ${where}.${key}`)
  return value
}

function num(parent: JsonRecord, key: string, where: string): number {
  const value = parent[key]
  if (typeof value !== 'number') throw new Error(`deployments/testnet.json has no ${where}.${key}`)
  return value
}

function feed(parent: JsonRecord, key: string, where: string): FeedRef {
  const value = obj(parent, key, where)
  return {
    oracle: str(value, 'feed', `${where}.${key}`),
    symbol: str(value, 'symbol', `${where}.${key}`),
  }
}

function tokenPair(value: unknown, where: string): readonly [string, string] {
  if (!Array.isArray(value) || typeof value[0] !== 'string' || typeof value[1] !== 'string') {
    throw new Error(`deployments/testnet.json has no token pair at ${where}`)
  }
  return [value[0], value[1]]
}

function aquariusVenue(lane: JsonRecord, where: string): LaneVenue {
  const pool = obj(lane, 'aquarius', where)
  return {
    kind: 'aquarius',
    address: str(pool, 'address', `${where}.aquarius`),
    feeBps: BigInt(num(pool, 'feeBps', `${where}.aquarius`)),
    poolIndex: str(pool, 'index', `${where}.aquarius`),
    tokens: tokenPair(pool.tokens, `${where}.aquarius.tokens`),
  }
}

function soroswapVenue(lane: JsonRecord, where: string): LaneVenue {
  const pair = obj(lane, 'soroswap', where)
  const at = `${where}.soroswap`
  return {
    kind: 'soroswap',
    address: str(pair, 'pair', at),
    feeBps: BigInt(num(pair, 'feeBps', at)),
    poolIndex: undefined,
    tokens: [str(pair, 'token0', at), str(pair, 'token1', at)],
  }
}

/**
 * Lane A trades only its own Aquarius pool: the public Soroswap Circle pair needs far more
 * EURC than testnet holds, so it stays on the desk and off the mandate.
 */
export function readLane(deployment: PreviousDeployment, id: LaneId): Lane {
  const where = id === 'a' ? 'laneA' : 'laneB'
  const lane = obj(deployment, where, '')
  const fair = obj(lane, 'fair', where)
  const venues =
    id === 'a'
      ? [aquariusVenue(lane, where)]
      : [aquariusVenue(lane, where), soroswapVenue(lane, where)]
  return {
    id,
    label: str(lane, 'label', where),
    coin: str(lane, 'coin', where),
    quote: str(lane, 'quote', where),
    fxFeed: feed(fair, 'fx', `${where}.fair`),
    quoteFeed: feed(fair, 'quote', `${where}.fair`),
    crossFeed: isRecord(fair.cross) ? feed(fair, 'cross', `${where}.fair`) : undefined,
    venues,
  }
}

export function parseLaneId(text: string | undefined): LaneId {
  const lane = (text ?? 'b').toLowerCase()
  if (lane !== 'a' && lane !== 'b') throw new Error(`--lane must be a or b, not ${text}`)
  return lane
}
