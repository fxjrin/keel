import {
  Account,
  Address,
  BASE_FEE,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  type xdr,
} from '@stellar/stellar-sdk'
import type { TestnetConfig } from './config'
import type { RawEvent } from './lane'

const TX_TIMEOUT_S = 60
const EVENTS_PAGE = 500
const MAX_PAGES = 20

export interface Chain {
  server: rpc.Server
  passphrase: string
  /** Simulation needs a source account but never loads or charges it. */
  source: string
}

export function createChain(config: TestnetConfig): Chain {
  return {
    server: new rpc.Server(config.rpcUrl),
    passphrase: config.passphrase,
    source: config.treasury,
  }
}

/** A failed read; `code` is the contract error when the call itself failed. */
export class ReadError extends Error {
  readonly code: number | undefined

  constructor(message: string, code: number | undefined) {
    super(message)
    this.name = 'ReadError'
    this.code = code
  }
}

const contractCode = (text: string): number | undefined => {
  const match = /Error\(Contract, #(\d+)\)/.exec(text)
  return match?.[1] === undefined ? undefined : Number(match[1])
}

export const u32 = (value: number): xdr.ScVal => nativeToScVal(value, { type: 'u32' })
export const address = (value: string): xdr.ScVal => new Address(value).toScVal()

/** Calls a read-only contract function by simulation and returns its result as plain values. */
export async function read(
  chain: Chain,
  contract: string,
  method: string,
  args: xdr.ScVal[],
): Promise<unknown> {
  const tx = new TransactionBuilder(new Account(chain.source, '0'), {
    fee: BASE_FEE,
    networkPassphrase: chain.passphrase,
  })
    .addOperation(Operation.invokeContractFunction({ contract, function: method, args }))
    .setTimeout(TX_TIMEOUT_S)
    .build()
  const simulation = await chain.server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(simulation)) {
    throw new ReadError(`${method} failed`, contractCode(simulation.error))
  }
  const value = simulation.result?.retval
  if (!value) throw new ReadError(`${method} returned nothing`, undefined)
  return scValToNative(value)
}

export interface EventPage {
  events: RawEvent[]
  cursor: string
  latestLedger: number
}

const symbolTopic = (name: string): string =>
  nativeToScVal(name, { type: 'symbol' }).toXDR('base64')

// Soroswap pairs publish their name as a string topic, not a symbol.
const stringTopic = (name: string): string =>
  nativeToScVal(name, { type: 'string' }).toXDR('base64')

export interface EventSources {
  keel: string
  mandateId: number
  aquarius: readonly string[]
  soroswap: readonly string[]
}

/** Keel receipts for one mandate plus the reserve updates of its pools. */
export function eventFilters(sources: EventSources): rpc.Api.EventFilter[] {
  const receipts: rpc.Api.EventFilter = {
    type: 'contract',
    contractIds: [sources.keel],
    topics: [[symbolTopic('rebalanced'), u32(sources.mandateId).toXDR('base64')]],
  }
  const aquarius: rpc.Api.EventFilter[] =
    sources.aquarius.length === 0
      ? []
      : [
          {
            type: 'contract',
            contractIds: [...sources.aquarius],
            topics: [[symbolTopic('update_reserves')]],
          },
        ]
  const soroswap: rpc.Api.EventFilter[] =
    sources.soroswap.length === 0
      ? []
      : [
          {
            type: 'contract',
            contractIds: [...sources.soroswap],
            topics: [[stringTopic('SoroswapPair'), symbolTopic('sync')]],
          },
        ]
  return [receipts, ...aquarius, ...soroswap]
}

const toRaw = (event: rpc.Api.EventResponse): RawEvent => ({
  ledger: event.ledger,
  closedAt: event.ledgerClosedAt,
  txHash: event.txHash,
  contractId: event.contractId?.contractId() ?? '',
  topic: event.topic.map((t) => scValToNative(t)),
  value: scValToNative(event.value),
})

const LEDGER_SHIFT = 32n

/** The ledger an event cursor stands at: `ledger << 32` with the position inside it below. */
const cursorLedger = (cursor: string): number =>
  Number(BigInt(cursor.split('-')[0] ?? '0') >> LEDGER_SHIFT)

/** Every matching event from `from` (a ledger or a cursor), following pages to the end. */
export async function readEvents(
  chain: { server: Pick<rpc.Server, 'getEvents'> },
  filters: rpc.Api.EventFilter[],
  from: { startLedger: number } | { cursor: string },
): Promise<EventPage> {
  let request: rpc.Api.GetEventsRequest =
    'cursor' in from
      ? { filters, cursor: from.cursor, limit: EVENTS_PAGE }
      : { filters, startLedger: from.startLedger, limit: EVENTS_PAGE }
  let collected: RawEvent[] = []
  let latestLedger = 0
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await chain.server.getEvents(request)
    collected = [...collected, ...response.events.map(toRaw)]
    latestLedger = response.latestLedger
    request = { filters, cursor: response.cursor, limit: EVENTS_PAGE }
    // The server scans a limited span per call, so a short or empty page is not yet the end.
    if (cursorLedger(response.cursor) >= response.latestLedger) break
  }
  // A capped walk resumes from the same cursor on the next poll.
  return { events: collected, cursor: request.cursor ?? '', latestLedger }
}
