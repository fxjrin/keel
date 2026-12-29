import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { StrKey } from '@stellar/stellar-sdk'

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
export const DEPLOYMENT_FILE = resolve(REPO_ROOT, 'deployments/testnet.json')
export const FRIENDBOT_URL = 'https://friendbot.stellar.org'

/** A classic asset the keeper holds a trustline for, so bounties paid in it can land. */
export interface ClassicAsset {
  code: string
  issuer: string
}

export interface Deployment {
  rpcUrl: string
  networkPassphrase: string
  /** Undefined until keel is deployed and written into the file. */
  keel?: { contract: string; mandates: readonly number[] }
  bountyAssets: readonly ClassicAsset[]
}

// the classic assets a keel mandate on the testnet lanes pays bounties in
const BOUNTY_TOKENS = ['usdc', 'eurc', 'tbrl'] as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${DEPLOYMENT_FILE}: ${field} is missing`)
  }
  return value
}

function mandateId(value: unknown): number | undefined {
  const id = isRecord(value) ? value.id : value
  return typeof id === 'number' && Number.isInteger(id) && id > 0 ? id : undefined
}

/** Reads `keel.contract` and the ids under `keel.mandates` (a list, or a map of lane to id). */
function keelSection(value: unknown): Deployment['keel'] {
  if (!isRecord(value)) return undefined
  const contract = value.contract ?? value.contractId
  if (typeof contract !== 'string' || !StrKey.isValidContract(contract)) return undefined
  const listed = Array.isArray(value.mandates)
    ? value.mandates
    : isRecord(value.mandates)
      ? Object.values(value.mandates)
      : []
  const mandates = listed.map(mandateId).filter((id): id is number => id !== undefined)
  return mandates.length > 0 ? { contract, mandates } : undefined
}

function bountyAssets(tokens: unknown): ClassicAsset[] {
  if (!isRecord(tokens)) throw new Error(`${DEPLOYMENT_FILE}: tokens is missing`)
  return BOUNTY_TOKENS.map((name) => {
    const token = tokens[name]
    if (!isRecord(token)) throw new Error(`${DEPLOYMENT_FILE}: tokens.${name} is missing`)
    return {
      code: text(token.code, `tokens.${name}.code`),
      issuer: text(token.issuer, `tokens.${name}.issuer`),
    }
  })
}

export function readDeployment(file: string = DEPLOYMENT_FILE): Deployment {
  if (!existsSync(file)) throw new Error(`${file} not found; run pnpm setup:testnet first`)
  const doc: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (!isRecord(doc)) throw new Error(`${file} is not a JSON object`)
  const keel = keelSection(doc.keel)
  return {
    rpcUrl: process.env.KEEL_RPC_URL ?? text(doc.rpcUrl, 'rpcUrl'),
    networkPassphrase: text(doc.networkPassphrase, 'networkPassphrase'),
    ...(keel ? { keel } : {}),
    bountyAssets: bountyAssets(doc.tokens),
  }
}
