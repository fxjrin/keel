import type { LaneConfig, LaneVenue, TestnetConfig } from './config'

export interface Pool {
  /** Names the pool in the address bar, such as tbrl-aquarius. */
  id: string
  lane: LaneConfig
  venue: LaneVenue
}

/** Every testnet pool Keel holds a mandate for, the demo coin first. */
export const listPools = ({ lanes }: TestnetConfig): Pool[] =>
  [lanes.b, lanes.a].flatMap((lane) =>
    lane.mandateId === null
      ? []
      : lane.venues.map((venue) => ({
          id: `${lane.coin.code.toLowerCase()}-${venue.kind}`,
          lane,
          venue,
        })),
  )
