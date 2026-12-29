import {
  Address,
  Asset,
  BASE_FEE,
  Keypair,
  Operation,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk'
import { FRIENDBOT_URL, NETWORK_PASSPHRASE, RPC_URL } from './testnet.js'

export const server = new rpc.Server(RPC_URL)

export interface Sent {
  hash: string
  returnValue: xdr.ScVal | undefined
}

const TX_TIMEOUT_SECONDS = 120
const POLL_ATTEMPTS = 60
const POLL_INTERVAL_MS = 1_000

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export const log = (message: string): void => {
  process.stdout.write(`${message}\n`)
}

export type Landed = rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse

/** Waits until the transaction is in a ledger, whether it succeeded or failed there. */
export async function landed(hash: string): Promise<Landed> {
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
    const result = await server.getTransaction(hash)
    if (result.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) return result
    await sleep(POLL_INTERVAL_MS)
  }
  throw new Error(`transaction ${hash} was not confirmed in time`)
}

async function confirm(hash: string): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
  const result = await landed(hash)
  if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error(`transaction ${hash} failed: ${result.resultXdr.toXDR('base64')}`)
  }
  return result
}

/** Submits a signed transaction and returns its hash without waiting for the ledger. */
export async function submit(tx: Transaction): Promise<string> {
  const sent = await server.sendTransaction(tx)
  if (sent.status === 'ERROR') {
    throw new Error(`submission rejected: ${sent.errorResult?.toXDR('base64') ?? 'unknown'}`)
  }
  return sent.hash
}

/** Builds, simulates when it carries a Soroban operation, signs and waits for the result. */
export async function send(
  source: Keypair,
  operations: xdr.Operation[],
  extraSigners: Keypair[] = [],
): Promise<Sent> {
  const account = await server.getAccount(source.publicKey())
  const builder = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  }).setTimeout(TX_TIMEOUT_SECONDS)
  operations.forEach((op) => builder.addOperation(op))
  const built = builder.build()
  const isSoroban = operations.some((op) => op.body.type === 'invokeHostFunction')
  const tx = isSoroban ? await simulated(built) : built
  tx.sign(source, ...extraSigners)
  const hash = await submit(tx)
  const result = await confirm(hash)
  return { hash, returnValue: result.returnValue }
}

async function simulated(tx: Transaction): Promise<Transaction> {
  const simulation = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(`simulation failed: ${simulation.error}`)
  }
  return rpc.assembleTransaction(tx, simulation).build()
}

export async function invoke(
  source: Keypair,
  contract: string,
  method: string,
  args: xdr.ScVal[],
): Promise<Sent> {
  return send(source, [Operation.invokeContractFunction({ contract, function: method, args })])
}

/** Read-only call through simulation; nothing is submitted. */
export async function read(
  source: string,
  contract: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<xdr.ScVal> {
  const account = await server.getAccount(source)
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(Operation.invokeContractFunction({ contract, function: method, args }))
    .setTimeout(TX_TIMEOUT_SECONDS)
    .build()
  const simulation = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(`${method} on ${contract} failed: ${simulation.error}`)
  }
  const retval = simulation.result?.retval
  if (!retval) throw new Error(`${method} on ${contract} returned nothing`)
  return retval
}

async function accountExists(account: string): Promise<boolean> {
  const key = xdr.LedgerKey.account(
    new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(account).xdrAccountId() }),
  )
  const { entries } = await server.getLedgerEntries(key)
  return entries.length > 0
}

/** Funds the account with friendbot unless it already exists; returns the funding tx hash. */
export async function ensureFunded(account: string): Promise<string | undefined> {
  if (await accountExists(account)) return undefined
  const result = await server.fundAddress(account, FRIENDBOT_URL)
  return result.txHash
}

/** Adds friendbot XLM to an existing account by funding a throwaway account and merging it in. */
export async function ensureXlm(account: Keypair, minimum: bigint): Promise<string | undefined> {
  const entry = await server.getAccountEntry(account.publicKey())
  if (entry.balance >= minimum) return undefined
  const donor = Keypair.random()
  await server.fundAddress(donor.publicKey(), FRIENDBOT_URL)
  const sent = await send(donor, [Operation.accountMerge({ destination: account.publicKey() })])
  return sent.hash
}

/** Trustline balance in stroops, or undefined when the account has no trustline. */
export async function trustlineBalance(account: string, asset: Asset): Promise<bigint | undefined> {
  const key = xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({
      accountId: Keypair.fromPublicKey(account).xdrAccountId(),
      asset: asset.toTrustLineXdrObject(),
    }),
  )
  const { entries } = await server.getLedgerEntries(key)
  const data = entries[0]?.val
  return data?.type === 'trustline' ? data.value.balance : undefined
}

/** Deploys the asset's contract unless it exists; returns the deploy tx hash when it ran. */
export async function ensureAssetContract(
  source: Keypair,
  asset: Asset,
): Promise<{ contract: string; hash?: string }> {
  const contract = asset.contractId(NETWORK_PASSPHRASE)
  const existing = await server
    .getContractData(contract, xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.Persistent)
    .catch(() => null)
  if (existing) return { contract }
  const sent = await send(source, [Operation.createStellarAssetContract({ asset })])
  return { contract, hash: sent.hash }
}

/** The classic asset behind a Stellar Asset Contract, from its `CODE:ISSUER` name. */
export async function sacAsset(caller: string, sac: string): Promise<Asset> {
  const name = String(scValToNative(await read(caller, sac, 'name')))
  if (name === 'native') return Asset.native()
  const [code, issuer] = name.split(':')
  if (!code || !issuer) throw new Error(`${sac} is not a Stellar Asset Contract (name ${name})`)
  return new Asset(code, issuer)
}

/** Ledgers that deployed code, instances and mandates are kept alive for: about 5.5 months. */
export const LONG_TTL_LEDGERS = 2_900_000

export const instanceKey = (contract: string): xdr.LedgerKey =>
  contractDataKey(contract, xdr.ScVal.scvLedgerKeyContractInstance())

export const contractDataKey = (contract: string, key: xdr.ScVal): xdr.LedgerKey =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key,
      durability: xdr.ContractDataDurability.persistent,
    }),
  )

export const codeKey = (wasmHash: Buffer): xdr.LedgerKey =>
  xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: wasmHash }))

/** The last ledger each entry stays live through, or undefined for an entry that is missing. */
export async function liveUntil(keys: readonly xdr.LedgerKey[]): Promise<(number | undefined)[]> {
  const { entries } = await server.getLedgerEntries(...keys)
  const byKey = new Map(entries.map((e) => [e.key.toXDR('base64'), e.liveUntilLedgerSeq]))
  return keys.map((key) => byKey.get(key.toXDR('base64')))
}

/** Extends every entry to LONG_TTL_LEDGERS from now; returns the tx hash. */
export async function extendTtl(source: Keypair, keys: readonly xdr.LedgerKey[]): Promise<string> {
  const account = await server.getAccount(source.publicKey())
  const raw = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .setSorobanData(new SorobanDataBuilder().setReadOnly([...keys]).build())
    .addOperation(Operation.extendFootprintTtl({ extendTo: LONG_TTL_LEDGERS }))
    .setTimeout(TX_TIMEOUT_SECONDS)
    .build()
  const tx = await server.prepareTransaction(raw)
  tx.sign(source)
  const hash = await submit(tx)
  await confirm(hash)
  return hash
}

/** The network's longest entry lifetime in ledgers, which bounds allowance expiry. */
export async function maxEntryTtl(): Promise<number> {
  const key = xdr.LedgerKey.configSetting(
    new xdr.LedgerKeyConfigSetting({
      configSettingId: xdr.ConfigSettingId.configSettingStateArchival,
    }),
  )
  const { entries } = await server.getLedgerEntries(key)
  const data = entries[0]?.val
  const setting = data?.type === 'configSetting' ? data.configSetting : undefined
  if (setting?.type !== 'configSettingStateArchival') {
    throw new Error('the RPC returned no state archival settings')
  }
  return setting.stateArchivalSettings.maxEntryTtl
}

/** Uploads the wasm unless the network already has it; returns the upload tx hash when it ran. */
export async function uploadWasm(
  source: Keypair,
  wasm: Buffer,
  hash: Buffer,
): Promise<string | undefined> {
  const [existing] = await liveUntil([codeKey(hash)])
  if (existing !== undefined) return undefined
  const sent = await send(source, [Operation.uploadContractWasm({ wasm })])
  return sent.hash
}

export async function deployContract(
  source: Keypair,
  wasmHash: Buffer,
): Promise<{ contract: string; hash: string }> {
  const sent = await send(source, [
    Operation.createCustomContract({ address: new Address(source.publicKey()), wasmHash }),
  ])
  if (!sent.returnValue) throw new Error(`deploy ${sent.hash} returned no contract address`)
  return { contract: Address.fromScVal(sent.returnValue).toString(), hash: sent.hash }
}
