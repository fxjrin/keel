import { Networks } from '@stellar/stellar-sdk'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface DeskConfig {
  rpcUrl: string
  horizonUrl: string
  networkPassphrase: string
  /** Any valid account id; reads are simulated and never submitted, so it needs no funds. */
  reader: string
  evidenceDir: string
  port: number
  allowedOrigins: string[]
  sampleIntervalMs: number
}

const here = dirname(fileURLToPath(import.meta.url))

// Simulation does not load the source account, so the all-zero key works as a placeholder.
const PLACEHOLDER_READER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'

export const DEFAULT_RPC_URL = 'https://soroban-rpc.mainnet.stellar.gateway.fm'
export const DEFAULT_HORIZON_URL = 'https://horizon.stellar.org'

export function loadConfig(env: NodeJS.ProcessEnv = process.env): DeskConfig {
  return {
    rpcUrl: env.KEEL_RPC_URL ?? DEFAULT_RPC_URL,
    horizonUrl: env.KEEL_HORIZON_URL ?? DEFAULT_HORIZON_URL,
    networkPassphrase: Networks.PUBLIC,
    reader: env.KEEL_READER ?? PLACEHOLDER_READER,
    evidenceDir: resolve(env.KEEL_EVIDENCE_DIR ?? resolve(here, '../../../evidence')),
    port: Number(env.KEEL_DESK_PORT ?? '8788'),
    allowedOrigins: (env.KEEL_ALLOWED_ORIGINS ?? 'http://localhost:5173').split(','),
    sampleIntervalMs: Number(env.KEEL_SAMPLE_INTERVAL_MS ?? '60000'),
  }
}
