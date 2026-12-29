import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Keypair, xdr } from '@stellar/stellar-sdk'
import { REPO_ROOT } from './accounts.js'
import { type TxLog, isRecord } from './deployment.js'
import {
  LONG_TTL_LEDGERS,
  codeKey,
  deployContract,
  extendTtl,
  instanceKey,
  liveUntil,
  log,
  server,
  uploadWasm,
} from './net.js'

export const BUILD_COMMAND = ['stellar', 'contract', 'build', '--package', 'keel'] as const
const WASM_PATH = resolve(REPO_ROOT, 'target/wasm32v1-none/release/keel.wasm')
const LEDGERS_PER_DAY = 17_280
// a rerun within a week of the last extension leaves the TTLs alone
const TTL_SLACK_LEDGERS = 7 * LEDGERS_PER_DAY

export interface KeelContract {
  contractId: string
  wasmHash: string
  wasmBytes: number
  deployedAtLedger: number
}

/** The contract recorded by an earlier run, if the record is complete. */
export function previousContract(keel: unknown): KeelContract | undefined {
  if (!isRecord(keel)) return undefined
  const { contractId, wasmHash, wasmBytes, deployedAtLedger } = keel
  if (
    typeof contractId !== 'string' ||
    typeof wasmHash !== 'string' ||
    typeof wasmBytes !== 'number' ||
    typeof deployedAtLedger !== 'number'
  ) {
    return undefined
  }
  return { contractId, wasmHash, wasmBytes, deployedAtLedger }
}

function buildWasm(): Buffer {
  const [command, ...args] = BUILD_COMMAND
  log(`building keel: ${BUILD_COMMAND.join(' ')}`)
  execFileSync(command, args, { cwd: REPO_ROOT, stdio: 'inherit' })
  return readFileSync(WASM_PATH)
}

/**
 * Builds keel and deploys it unless the recorded contract already runs this exact wasm, so a
 * rerun with an unchanged build reuses the contract and its mandates.
 */
export async function ensureKeel(
  deployer: Keypair,
  recorded: unknown,
  txs: TxLog,
): Promise<KeelContract> {
  const wasm = buildWasm()
  const hash = createHash('sha256').update(wasm).digest()
  const wasmHash = hash.toString('hex')
  const previous = previousContract(recorded)
  if (previous?.wasmHash === wasmHash) {
    const [instance] = await liveUntil([instanceKey(previous.contractId)])
    if (instance !== undefined) {
      log(`keel ${previous.contractId} already runs wasm ${wasmHash}`)
      return previous
    }
  }
  log(`uploading keel wasm ${wasmHash} (${wasm.length} bytes)`)
  txs.record('keel.upload', await uploadWasm(deployer, wasm, hash))
  const deployed = await deployContract(deployer, hash)
  txs.record('keel.deploy', deployed.hash)
  const { sequence } = await server.getLatestLedger()
  log(`deployed keel ${deployed.contract}`)
  return {
    contractId: deployed.contract,
    wasmHash,
    wasmBytes: wasm.length,
    deployedAtLedger: sequence,
  }
}

export const keelCodeKeys = (keel: KeelContract): xdr.LedgerKey[] => [
  instanceKey(keel.contractId),
  codeKey(Buffer.from(keel.wasmHash, 'hex')),
]

/**
 * Extends every key to LONG_TTL_LEDGERS unless all of them already reach close to it; returns
 * the extension tx hash and the ledger the entries now live through.
 */
export async function ensureLongTtl(
  source: Keypair,
  keys: readonly xdr.LedgerKey[],
): Promise<{ hash: string | undefined; liveUntilLedger: number }> {
  const [{ sequence }, current] = await Promise.all([server.getLatestLedger(), liveUntil(keys)])
  const wanted = sequence + LONG_TTL_LEDGERS - TTL_SLACK_LEDGERS
  const missing = current.findIndex((ledger) => ledger === undefined)
  if (missing >= 0) throw new Error(`ledger entry ${missing} for the TTL extension does not exist`)
  if (current.every((ledger) => (ledger ?? 0) >= wanted)) {
    return { hash: undefined, liveUntilLedger: Math.min(...current.map((ledger) => ledger ?? 0)) }
  }
  log(`extending ${keys.length} keel entries to ${LONG_TTL_LEDGERS} ledgers`)
  const hash = await extendTtl(source, keys)
  const after = await liveUntil(keys)
  return { hash, liveUntilLedger: Math.min(...after.map((ledger) => ledger ?? 0)) }
}
