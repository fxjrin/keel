import { useEffect, useState } from 'react'
import {
  type Chain,
  ReadError,
  address,
  createChain,
  eventFilters,
  read,
  readEvents,
  u32,
} from './chain'
import type { LaneConfig, TestnetConfig } from './config'
import {
  type HaltReason,
  type LaneEvent,
  type MandateState,
  type MandateView,
  type VenueStatus,
  decodeEvent,
  decodeMandate,
  decodeState,
  decodeStatus,
  haltReason,
} from './lane'

const POLL_MS = 10_000
// The oldest retained ledger can roll forward between the health read and the events read.
const RETENTION_MARGIN_LEDGERS = 100
// Pool history from a little before the contract went live shows where each pool started.
const HISTORY_BEFORE_DEPLOY_LEDGERS = 1_000

export interface MandateBundle {
  mandate: MandateView
  state: MandateState
}

export async function readMandateBundle(
  chain: Chain,
  keel: string,
  id: number,
): Promise<MandateBundle> {
  const [mandate, state] = await Promise.all([
    read(chain, keel, 'mandate', [u32(id)]).then(decodeMandate),
    read(chain, keel, 'state', [u32(id)]).then(decodeState),
  ])
  return { mandate, state }
}

export interface LaneData extends MandateBundle {
  /** Null while the contract refuses to price the pools; `halt` says why. */
  statuses: VenueStatus[] | null
  halt: HaltReason | null
  balances: { coin: bigint; quote: bigint }
  events: readonly LaneEvent[]
  readAt: number
}

export type LaneState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: LaneData; refreshFailed: boolean }

async function readStatuses(
  chain: Chain,
  keel: string,
  id: number,
): Promise<{ statuses: VenueStatus[] | null; halt: HaltReason | null }> {
  try {
    return { statuses: decodeStatus(await read(chain, keel, 'status', [u32(id)])), halt: null }
  } catch (error) {
    const halt = error instanceof ReadError ? haltReason(error.code) : null
    if (halt === null) throw error
    return { statuses: null, halt }
  }
}

const balanceOf = async (chain: Chain, token: string, owner: string): Promise<bigint> => {
  const value = await read(chain, token, 'balance', [address(owner)])
  if (typeof value !== 'bigint') throw new ReadError('balance is not an integer', undefined)
  return value
}

const belongsTo = (event: LaneEvent, lane: LaneConfig): boolean =>
  event.kind === 'rebalance'
    ? event.mandateId === lane.mandateId
    : lane.venues.some((v) => v.address === event.address)

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : 'Unexpected response'

/** Polls the lane's mandate, pools, treasury balances and new events every ten seconds. */
export function useLane(config: TestnetConfig, lane: LaneConfig): LaneState {
  const [state, setState] = useState<LaneState>({ status: 'loading' })
  const keel = config.keel?.contractId ?? null
  const deployedAt = config.keel?.deployedAtLedger ?? 0
  const mandateId = lane.mandateId

  useEffect(() => {
    if (keel === null || mandateId === null) return
    const chain = createChain(config)
    const filters = eventFilters({
      keel,
      mandateId,
      aquarius: lane.venues.filter((v) => v.kind === 'aquarius').map((v) => v.address),
      soroswap: lane.venues.filter((v) => v.kind === 'soroswap').map((v) => v.address),
    })
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let cursor: string | null = null
    let events: LaneEvent[] = []

    const poll = async (): Promise<void> => {
      try {
        const from =
          cursor === null
            ? {
                startLedger: Math.max(
                  (await chain.server.getHealth()).oldestLedger + RETENTION_MARGIN_LEDGERS,
                  deployedAt - HISTORY_BEFORE_DEPLOY_LEDGERS,
                ),
              }
            : { cursor }
        const [page, bundle, priced, coin, quote] = await Promise.all([
          readEvents(chain, filters, from),
          readMandateBundle(chain, keel, mandateId),
          readStatuses(chain, keel, mandateId),
          balanceOf(chain, lane.coin.sac, config.treasury),
          balanceOf(chain, lane.quote.sac, config.treasury),
        ])
        if (stopped) return
        cursor = page.cursor
        const fresh = page.events.flatMap((raw) => {
          const decoded = decodeEvent(raw)
          return decoded && belongsTo(decoded, lane) ? [decoded] : []
        })
        events = [...events, ...fresh]
        const data: LaneData = {
          ...bundle,
          ...priced,
          balances: { coin, quote },
          events,
          readAt: Date.now(),
        }
        setState({ status: 'ready', data, refreshFailed: false })
      } catch (error) {
        if (stopped) return
        setState((prev) =>
          prev.status === 'ready'
            ? { ...prev, refreshFailed: true }
            : { status: 'error', message: messageOf(error) },
        )
      }
      if (!stopped) timer = setTimeout(() => void poll(), POLL_MS)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [config, lane, keel, mandateId, deployedAt])

  return state
}

export type MandatesState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; bundles: ReadonlyMap<number, MandateBundle>; readAt: number }

/** Reads each lane's mandate and today's spend once. */
export function useMandates(config: TestnetConfig, ids: readonly number[]): MandatesState {
  const [state, setState] = useState<MandatesState>({ status: 'loading' })
  const keel = config.keel?.contractId ?? null
  const key = ids.join(',')

  useEffect(() => {
    if (keel === null) return
    let stopped = false
    const chain = createChain(config)
    const wanted = key === '' ? [] : key.split(',').map(Number)
    Promise.all(wanted.map(async (id) => [id, await readMandateBundle(chain, keel, id)] as const))
      .then((pairs) => {
        if (!stopped) setState({ status: 'ready', bundles: new Map(pairs), readAt: Date.now() })
      })
      .catch((error: unknown) => {
        if (!stopped) setState({ status: 'error', message: messageOf(error) })
      })
    return () => {
      stopped = true
    }
  }, [config, keel, key])

  return state
}
