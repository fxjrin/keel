import {
  Account,
  BASE_FEE,
  type Keypair,
  type Transaction,
  TransactionBuilder,
  rpc,
  xdr,
} from '@stellar/stellar-sdk'

export interface Chain {
  server: rpc.Server
  networkPassphrase: string
}

/** Whoever approves transactions for one account: a key in memory or a wallet. */
export interface Signer {
  address: string
  sign: (tx: Transaction) => Promise<Transaction>
}

export const keypairSigner = (keypair: Keypair): Signer => ({
  address: keypair.publicKey(),
  sign: async (tx) => {
    tx.sign(keypair)
    return tx
  },
})

/** A contract call that failed in simulation; `code` is the contract error when one surfaced. */
export class SimulationError extends Error {
  readonly code: number | undefined

  constructor(message: string, code: number | undefined) {
    super(message)
    this.name = 'SimulationError'
    this.code = code
  }
}

export type Submitted =
  | { ok: true; hash: string; ledger: number; returnValue: xdr.ScVal | undefined }
  | { ok: false; hash: string; reason: string; code: number | undefined }

const TX_TIMEOUT_SECONDS = 60
const CONFIRM_ATTEMPTS = 60
const CONFIRM_INTERVAL_MS = 1_000

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

/** First contract error code in a host error text such as `Error(Contract, #1212)`. */
export function contractErrorCode(text: string): number | undefined {
  const match = /Error\(Contract, #(\d+)\)/.exec(text)
  return match?.[1] === undefined ? undefined : Number(match[1])
}

/** First contract error carried in a topic of the diagnostic events of a failed transaction. */
export function contractErrorFromEvents(
  events: readonly xdr.DiagnosticEvent[],
): number | undefined {
  for (const diagnostic of events) {
    for (const topic of diagnostic.event.body.v0.topics) {
      if (topic.type === 'scvError' && topic.error.type === 'sceContract') {
        return topic.error.contractCode
      }
    }
  }
  return undefined
}

const build = (chain: Chain, account: Account, operation: xdr.Operation): Transaction =>
  new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: chain.networkPassphrase })
    .addOperation(operation)
    .setTimeout(TX_TIMEOUT_SECONDS)
    .build()

/** Simulates one contract call; throws a `SimulationError` when the call fails. */
export async function simulate(
  chain: Chain,
  source: string,
  operation: xdr.Operation,
): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
  // simulation ignores the sequence number, so no account fetch is needed
  const simulation = await chain.server.simulateTransaction(
    build(chain, new Account(source, '0'), operation),
  )
  if (rpc.Api.isSimulationError(simulation)) {
    throw new SimulationError(simulation.error, contractErrorCode(simulation.error))
  }
  return simulation
}

/** Return value of a read-only contract call, computed by simulation. */
export async function read(
  chain: Chain,
  source: string,
  operation: xdr.Operation,
): Promise<xdr.ScVal> {
  const simulation = await simulate(chain, source, operation)
  const value = simulation.result?.retval
  if (!value) throw new SimulationError('the call returned nothing', undefined)
  return value
}

async function confirm(chain: Chain, hash: string): Promise<Submitted> {
  for (let attempt = 0; attempt < CONFIRM_ATTEMPTS; attempt++) {
    const result = await chain.server.getTransaction(hash)
    if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return { ok: true, hash, ledger: result.ledger, returnValue: result.returnValue }
    }
    if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
      const code = contractErrorFromEvents(result.diagnosticEventsXdr ?? [])
      return { ok: false, hash, reason: 'failed on-chain', code }
    }
    await sleep(CONFIRM_INTERVAL_MS)
  }
  return { ok: false, hash, reason: 'not confirmed in time', code: undefined }
}

/** Signs and sends a transaction that was assembled from a simulation, then waits for it. */
export async function send(chain: Chain, signer: Signer, tx: Transaction): Promise<Submitted> {
  const sent = await chain.server.sendTransaction(await signer.sign(tx))
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
    const result = sent.errorResult?.result.type ?? sent.status
    return {
      ok: false,
      hash: sent.hash,
      reason: `rejected at submission (${result})`,
      code: undefined,
    }
  }
  return confirm(chain, sent.hash)
}

/**
 * Builds a contract call from the signer's account, simulates it and returns the assembled
 * transaction with the simulation, so the caller can inspect the result before sending.
 */
export async function prepare(
  chain: Chain,
  signer: Signer,
  operation: xdr.Operation,
): Promise<{ tx: Transaction; simulation: rpc.Api.SimulateTransactionSuccessResponse }> {
  const account = await chain.server.getAccount(signer.address)
  const draft = build(chain, account, operation)
  const simulation = await chain.server.simulateTransaction(draft)
  if (rpc.Api.isSimulationError(simulation)) {
    throw new SimulationError(simulation.error, contractErrorCode(simulation.error))
  }
  return { tx: rpc.assembleTransaction(draft, simulation).build(), simulation }
}

/** Sends classic operations (funding steps, trustlines) from `signer` and waits for them. */
export async function sendClassic(
  chain: Chain,
  signer: Signer,
  operations: readonly xdr.Operation[],
): Promise<Submitted> {
  const account = await chain.server.getAccount(signer.address)
  const builder = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: chain.networkPassphrase,
  }).setTimeout(TX_TIMEOUT_SECONDS)
  operations.forEach((operation) => builder.addOperation(operation))
  return send(chain, signer, builder.build())
}
