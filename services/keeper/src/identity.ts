import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { Asset, Keypair, Operation, xdr } from '@stellar/stellar-sdk'
import { type Chain, keypairSigner, sendClassic } from './chain.js'
import { type ClassicAsset, FRIENDBOT_URL, REPO_ROOT } from './config.js'

export const KEEPER_FILE = resolve(REPO_ROOT, '.keeper.local')
export const SECRET_VAR = 'KEEL_KEEPER_SECRET'

/** Where the key came from: the environment, an earlier run's local file, or a fresh keypair. */
export type KeySource = 'env' | 'file' | 'new'

const FILE_HEADER = '# Testnet keeper key written by pnpm keeper. Never commit this file.'

/**
 * The keeper key from `KEEL_KEEPER_SECRET`, else from the local key file, else a new random key
 * saved to that file (owner read and write only) so the next run keeps the same account.
 */
export function loadKeeperKey(
  env: NodeJS.ProcessEnv = process.env,
  file: string = KEEPER_FILE,
): { keypair: Keypair; source: KeySource } {
  const fromEnv = env[SECRET_VAR]
  if (fromEnv) return { keypair: Keypair.fromSecret(fromEnv), source: 'env' }
  if (existsSync(file)) {
    const saved = parseEnv(readFileSync(file, 'utf8'))[SECRET_VAR]
    if (!saved) throw new Error(`${file} has no ${SECRET_VAR}`)
    chmodSync(file, 0o600)
    return { keypair: Keypair.fromSecret(saved), source: 'file' }
  }
  const keypair = Keypair.random()
  writeFileSync(file, `${FILE_HEADER}\n${SECRET_VAR}=${keypair.secret()}\n`, { mode: 0o600 })
  return { keypair, source: 'new' }
}

const accountKey = (account: string): xdr.LedgerKey =>
  xdr.LedgerKey.account(
    new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(account).xdrAccountId() }),
  )

const trustlineKey = (account: string, asset: Asset): xdr.LedgerKey =>
  xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({
      accountId: Keypair.fromPublicKey(account).xdrAccountId(),
      asset: asset.toTrustLineXdrObject(),
    }),
  )

/** Ledger keys among `keys` that have no entry yet, compared by their XDR. */
async function missing(chain: Chain, keys: readonly xdr.LedgerKey[]): Promise<xdr.LedgerKey[]> {
  const { entries } = await chain.server.getLedgerEntries(...keys)
  const present = new Set(entries.map((entry) => entry.key.toXDR('base64')))
  return keys.filter((key) => !present.has(key.toXDR('base64')))
}

/**
 * Makes a judge's keeper account ready to earn: funds it with friendbot when it does not exist
 * and adds a trustline for every asset a bounty can be paid in.
 */
export async function prepareAccount(
  chain: Chain,
  keypair: Keypair,
  assets: readonly ClassicAsset[],
  log: (line: string) => void,
): Promise<void> {
  const account = keypair.publicKey()
  if ((await missing(chain, [accountKey(account)])).length > 0) {
    const funded = await chain.server.fundAddress(account, FRIENDBOT_URL)
    log(`funded ${account} with friendbot: tx ${funded.txHash}`)
  }
  const wanted = assets.map((a) => new Asset(a.code, a.issuer))
  const absent = new Set(
    (
      await missing(
        chain,
        wanted.map((asset) => trustlineKey(account, asset)),
      )
    ).map((key) => key.toXDR('base64')),
  )
  const toAdd = wanted.filter((asset) => absent.has(trustlineKey(account, asset).toXDR('base64')))
  if (toAdd.length === 0) return
  const sent = await sendClassic(
    chain,
    keypairSigner(keypair),
    toAdd.map((asset) => Operation.changeTrust({ asset })),
  )
  if (!sent.ok) throw new Error(`adding trustlines failed: ${sent.reason} (tx ${sent.hash})`)
  log(`added trustlines for ${toAdd.map((a) => a.getCode()).join(', ')}: tx ${sent.hash}`)
}
