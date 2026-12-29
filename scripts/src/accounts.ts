import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { Keypair } from '@stellar/stellar-sdk'

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const ENV_FILE = resolve(REPO_ROOT, '.env.local')
const ENV_HEADER = '# Testnet only. Written by scripts/src/accounts.ts; never commit this file.'

const SECRET_VARS = {
  deployer: 'KEEL_DEPLOYER_SECRET',
  treasury: 'KEEL_TREASURY_SECRET',
  noise: 'KEEL_NOISE_SECRET',
  keeperHosted: 'KEEL_KEEPER_HOSTED_SECRET',
  tbrlIssuer: 'KEEL_TBRL_ISSUER_SECRET',
  eurcFaucet: 'KEEL_EURC_FAUCET_SECRET',
  rogue: 'KEEL_ROGUE_SECRET',
} as const

export type Role = keyof typeof SECRET_VARS
export type Keys = Readonly<Record<Role, Keypair>>

const ROLES = Object.keys(SECRET_VARS) as Role[]

const readEnvFile = (): string => (existsSync(ENV_FILE) ? readFileSync(ENV_FILE, 'utf8') : '')

/**
 * Loads every role's key from .env.local and generates the missing ones. New secrets are
 * appended without touching other variables, and the file stays readable by the owner only.
 */
export function loadOrCreateKeys(): { keys: Keys; created: Role[] } {
  const text = readEnvFile()
  const env = parseEnv(text)
  const created = ROLES.filter((role) => !env[SECRET_VARS[role]])
  const generated = Object.fromEntries(created.map((role) => [role, Keypair.random()]))
  const keys = Object.fromEntries(
    ROLES.map((role) => [
      role,
      generated[role] ?? Keypair.fromSecret(env[SECRET_VARS[role]] ?? ''),
    ]),
  ) as Record<Role, Keypair>
  if (created.length > 0) {
    const base = text.length > 0 ? text.replace(/\n*$/, '\n') : `${ENV_HEADER}\n`
    const lines = created.map((role) => `${SECRET_VARS[role]}=${keys[role].secret()}`)
    writeFileSync(ENV_FILE, `${base}${lines.join('\n')}\n`, { mode: 0o600 })
  }
  if (existsSync(ENV_FILE)) chmodSync(ENV_FILE, 0o600)
  return { keys, created }
}

export const publicKeys = (keys: Keys): Record<Role, string> =>
  Object.fromEntries(ROLES.map((role) => [role, keys[role].publicKey()])) as Record<Role, string>
