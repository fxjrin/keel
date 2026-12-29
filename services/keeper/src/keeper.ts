import type { Keypair, xdr } from '@stellar/stellar-sdk'
import { type Chain, SimulationError, keypairSigner, prepare, read, send } from './chain.js'
import {
  type Decision,
  type Inventory,
  type OutsideSince,
  type Snapshot,
  decide,
  triage,
} from './decide.js'
import {
  type MandateView,
  type VenueRef,
  allowanceOp,
  balanceOp,
  decodeInt,
  decodeMandate,
  decodeReceipt,
  decodeState,
  decodeStatus,
  decodeText,
  feeFractionOp,
  mandateOp,
  rebalanceOp,
  stateOp,
  statusOp,
  symbolOp,
} from './keel.js'
import {
  type Labels,
  type LineContext,
  type Outcome,
  type TradeDecision,
  decisionLine,
  errorName,
  tradeLine,
} from './log.js'

export interface KeeperConfig {
  chain: Chain
  keypair: Keypair
  keel: string
  mandateIds: readonly number[]
  /** Ledgers to wait after a venue leaves the band, so other keepers can act first. */
  delayLedgers: number
  log: (line: string) => void
}

export interface Keeper {
  /** One pass over every mandate at the latest ledger. */
  tick: () => Promise<void>
  /** Runs a pass on every new ledger until `signal` aborts. */
  run: (signal: AbortSignal) => Promise<void>
}

interface Ledger {
  sequence: number
  closeTime: number
}

const POLL_MS = 1_000

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

const firstLine = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? 'unknown error'

const describeError = (error: unknown): string =>
  error instanceof SimulationError ? errorName(error.code, firstLine(error)) : firstLine(error)

const lesser = (a: bigint, b: bigint): bigint => (a < b ? a : b)

const quietState = (decision: Exclude<Decision, TradeDecision>): string => {
  switch (decision.kind) {
    case 'inside':
      return 'inside'
    case 'wait':
      return `wait:${decision.side}:${decision.readyAt}`
    case 'skip':
      return `skip:${decision.side}:${decision.reason}`
  }
}

export function createKeeper(config: KeeperConfig): Keeper {
  const { chain, keypair, keel, log } = config
  const signer = keypairSigner(keypair)
  const source = signer.address
  const fees = new Map<string, bigint>()
  const symbols = new Map<string, string>()
  const outside = new Map<number, OutsideSince>()
  // last quiet line per venue, so a steady state is logged once and not every ledger
  const quiet = new Map<string, string>()

  const call = (op: xdr.Operation): Promise<xdr.ScVal> => read(chain, source, op)

  function logChange(key: string, state: string, line: string): void {
    if (quiet.get(key) === state) return
    quiet.set(key, state)
    log(line)
  }

  async function symbol(token: string): Promise<string> {
    const known = symbols.get(token)
    if (known !== undefined) return known
    const code = decodeText(await call(symbolOp(token)), 'symbol')
    symbols.set(token, code)
    return code
  }

  async function aquariusFees(venues: readonly VenueRef[]): Promise<ReadonlyMap<string, bigint>> {
    const missing = venues.filter((v) => v.kind === 'aquarius' && !fees.has(v.address))
    for (const venue of missing) {
      fees.set(venue.address, decodeInt(await call(feeFractionOp(venue.address)), 'fee fraction'))
    }
    return new Map(fees)
  }

  const amountOf = async (op: xdr.Operation): Promise<bigint> =>
    decodeInt(await call(op), 'token amount')

  async function inventory(mandate: MandateView): Promise<Inventory> {
    const [coinBalance, coinAllowance, quoteBalance, quoteAllowance] = await Promise.all([
      amountOf(balanceOp(mandate.coin, mandate.treasury)),
      amountOf(allowanceOp(mandate.coin, mandate.treasury, keel)),
      amountOf(balanceOp(mandate.quote, mandate.treasury)),
      amountOf(allowanceOp(mandate.quote, mandate.treasury, keel)),
    ])
    return {
      coin: lesser(coinBalance, coinAllowance),
      quote: lesser(quoteBalance, quoteAllowance),
    }
  }

  async function execute(mandateId: number, decision: TradeDecision): Promise<Outcome> {
    const { plan } = decision
    const operation = rebalanceOp({
      keel,
      keeper: source,
      id: mandateId,
      venueIdx: decision.venueIdx,
      side: plan.side,
      amountIn: plan.amountIn,
      minOut: plan.minOut,
    })
    try {
      const { tx } = await prepare(chain, signer, operation)
      const sent = await send(chain, signer, tx)
      if (!sent.ok)
        return { kind: 'failed', hash: sent.hash, error: errorName(sent.code, sent.reason) }
      if (!sent.returnValue)
        return { kind: 'failed', hash: sent.hash, error: 'no receipt returned' }
      return { kind: 'landed', hash: sent.hash, receipt: decodeReceipt(sent.returnValue) }
    } catch (error) {
      if (error instanceof SimulationError) return { kind: 'refused', error: describeError(error) }
      throw error
    }
  }

  async function report(ctx: LineContext, decision: Decision): Promise<void> {
    if (decision.kind === 'trade') {
      log(tradeLine(ctx, decision, await execute(ctx.mandateId, decision)))
      return
    }
    logChange(
      `${ctx.mandateId}:${decision.venueIdx}`,
      quietState(decision),
      decisionLine(ctx, decision),
    )
  }

  async function passMandate(mandateId: number, ledger: Ledger): Promise<void> {
    const [statusValue, mandateValue, stateValue] = await Promise.all([
      call(statusOp(keel, mandateId)),
      call(mandateOp(keel, mandateId)),
      call(stateOp(keel, mandateId)),
    ])
    const mandate = decodeMandate(mandateValue)
    const state = decodeState(stateValue)
    const statuses = decodeStatus(statusValue)
    if (state.paused) {
      const line = `${new Date().toISOString()} ledger=${ledger.sequence} mandate=${mandateId} paused`
      logChange(`${mandateId}`, 'paused', line)
      return
    }
    quiet.delete(`${mandateId}`)
    const labels: Labels = { coin: await symbol(mandate.coin), quote: await symbol(mandate.quote) }
    const snapshot: Snapshot = {
      mandateId,
      ledger: ledger.sequence,
      closeTime: ledger.closeTime,
      mandate,
      state,
      statuses,
      aquariusFees: await aquariusFees(statuses.map((s) => s.venue)),
    }
    const tracked = triage(snapshot, outside.get(mandateId) ?? new Map(), config.delayLedgers)
    outside.set(mandateId, tracked.since)
    const ready = tracked.triaged.some(
      (t) => t.readyAt !== undefined && ledger.sequence >= t.readyAt,
    )
    const decisions = decide(
      snapshot,
      tracked.triaged,
      ready ? await inventory(mandate) : undefined,
    )
    const ctx: LineContext = { at: new Date(), ledger: ledger.sequence, mandateId, labels }
    // one at a time: every rebalance is signed from the same account sequence
    for (const decision of decisions) await report(ctx, decision)
  }

  async function pass(ledger: Ledger): Promise<void> {
    for (const mandateId of config.mandateIds) {
      try {
        await passMandate(mandateId, ledger)
      } catch (error) {
        const reason = describeError(error)
        const line = `${new Date().toISOString()} ledger=${ledger.sequence} mandate=${mandateId} unavailable: ${reason}`
        logChange(`${mandateId}`, `error:${reason}`, line)
      }
    }
  }

  async function latest(): Promise<Ledger> {
    const info = await chain.server.getLatestLedger()
    const closeTime = Number(info.closeTime)
    return {
      sequence: info.sequence,
      closeTime:
        Number.isFinite(closeTime) && closeTime > 0 ? closeTime : Math.floor(Date.now() / 1000),
    }
  }

  return {
    tick: async () => pass(await latest()),
    run: async (signal) => {
      let last = 0
      while (!signal.aborted) {
        try {
          const ledger = await latest()
          if (ledger.sequence > last) {
            last = ledger.sequence
            await pass(ledger)
          }
        } catch (error) {
          log(`${new Date().toISOString()} rpc error: ${firstLine(error)}`)
        }
        await sleep(POLL_MS)
      }
    },
  }
}
