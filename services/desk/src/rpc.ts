import {
  Account,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
  type xdr,
} from '@stellar/stellar-sdk'

const READ_TIMEOUT_SECONDS = 30
const MAX_ATTEMPTS = 6
const BASE_DELAY_MS = 500

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

/** Retries transient failures (network, 429, 5xx) with exponential backoff. */
export async function withRetry<T>(run: () => Promise<T>, attempts = MAX_ATTEMPTS): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await run()
    } catch (error: unknown) {
      if (error instanceof PermanentError) throw error
      lastError = error
      await sleep(BASE_DELAY_MS * 2 ** attempt)
    }
  }
  throw lastError
}

/** A failure that retrying cannot fix, such as a contract error in simulation. */
export class PermanentError extends Error {}

interface JsonRpcResponse<T> {
  result?: T
  error?: { code: number; message: string }
}

/** Sends one JSON-RPC request; used where the SDK would drop the raw XDR we want to keep. */
export async function jsonRpc<T>(url: string, method: string, params: unknown): Promise<T> {
  return withRetry(async () => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(60_000),
    })
    if (!response.ok) throw new Error(`${method} returned HTTP ${response.status}`)
    const body = (await response.json()) as JsonRpcResponse<T>
    if (body.error) {
      const message = `${method} failed: ${body.error.message}`
      // -32600 and -32602 are request errors; the same request fails the same way again.
      throw body.error.code === -32600 || body.error.code === -32602
        ? new PermanentError(message)
        : new Error(message)
    }
    if (body.result === undefined) throw new Error(`${method} returned no result`)
    return body.result
  })
}

/** Runs a read-only contract call through simulation; nothing is submitted. */
export async function readContract(
  server: rpc.Server,
  networkPassphrase: string,
  source: string,
  contract: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<unknown> {
  const account = new Account(source, '0')
  const tx = new TransactionBuilder(account, { fee: '100', networkPassphrase })
    .addOperation(Operation.invokeContractFunction({ contract, function: method, args }))
    .setTimeout(READ_TIMEOUT_SECONDS)
    .build()
  const simulation = await withRetry(() => server.simulateTransaction(tx))
  if (rpc.Api.isSimulationError(simulation)) {
    throw new PermanentError(`${method} on ${contract} failed: ${simulation.error}`)
  }
  const retval = simulation.result?.retval
  if (!retval) throw new PermanentError(`${method} on ${contract} returned nothing`)
  return scValToNative(retval)
}

export interface Reader {
  server: rpc.Server
  networkPassphrase: string
  source: string
}

export const read = (
  reader: Reader,
  contract: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<unknown> =>
  readContract(reader.server, reader.networkPassphrase, reader.source, contract, method, args)
