import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { format, resolveConfig } from 'prettier'
import { REPO_ROOT } from './accounts.js'

export const DEPLOYMENT_FILE = resolve(REPO_ROOT, 'deployments/testnet.json')

export type Txs = Readonly<Record<string, string>>

export type JsonRecord = Readonly<Record<string, unknown>>

export const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export interface PreviousDeployment {
  accounts?: { deployer?: string }
  txs?: Record<string, string>
  laneA?: { aquarius?: { seed?: unknown } }
  laneB?: { aquarius?: { seed?: unknown }; soroswap?: { seed?: unknown } }
  [key: string]: unknown
}

export interface TxLog {
  record: (label: string, hash: string | undefined) => void
  all: () => Txs
}

const toJson = (value: unknown): string =>
  `${JSON.stringify(value, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2)}\n`

export function readDeployment(): PreviousDeployment {
  if (!existsSync(DEPLOYMENT_FILE)) return {}
  return JSON.parse(readFileSync(DEPLOYMENT_FILE, 'utf8')) as PreviousDeployment
}

/** Merges into the file, so keys written by other tools survive a rerun. */
export function writeDeployment(sections: Record<string, unknown>): void {
  mkdirSync(dirname(DEPLOYMENT_FILE), { recursive: true })
  writeFileSync(DEPLOYMENT_FILE, toJson({ ...readDeployment(), ...sections }))
}

/** Applies the repo's Prettier style, so the committed file passes the format check. */
export async function formatDeployment(): Promise<void> {
  const options = await resolveConfig(DEPLOYMENT_FILE)
  const text = readFileSync(DEPLOYMENT_FILE, 'utf8')
  writeFileSync(DEPLOYMENT_FILE, await format(text, { ...options, filepath: DEPLOYMENT_FILE }))
}

/** Persists each hash as soon as it lands, so a failed run still leaves its receipts. */
export function createTxLog(initial: Txs): TxLog {
  let txs: Txs = initial
  return {
    record: (label, hash) => {
      if (!hash) return
      txs = { ...txs, [label]: hash }
      writeDeployment({ txs })
    },
    all: () => txs,
  }
}
