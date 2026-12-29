import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  Address,
  Asset,
  BASE_FEE,
  Networks,
  Operation,
  type Transaction,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk'
import { REPO_ROOT } from './accounts.js'
import { type CpVenue, type Fair, keeperTrade, payout } from './cp.js'
import { isRecord } from './deployment.js'
import { type Mandate, mandateScVal, parseReceipt, parseStatus, rebalanceArgs } from './keel.js'
import { BPS, UNIT } from './math.js'
import { addr, i128, u32 } from './scval.js'

const RPC_URL = process.env.KEEL_MAINNET_RPC_URL ?? 'https://mainnet.sorobanrpc.com'
const HORIZON_URL = 'https://horizon.stellar.org'
const PASSPHRASE = Networks.PUBLIC
const KEY_NAME = 'keel-mainnet'
const RECORD_PATH = resolve(REPO_ROOT, 'deployments/mainnet.json')
const WASM_PATH = resolve(REPO_ROOT, 'target/wasm32v1-none/release/keel.wasm')

const USDC = new Asset('USDC', 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN')
const NGNC = new Asset('NGNC', 'GASBV6W7GGED66MXEVC7YZHTWWYMSVYEY35USF2HJZBLABLYIFQGXZY6')
const REFLECTOR_FX = 'CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC'
const REFLECTOR_CEX = 'CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN'
const POOLS: readonly (CpVenue & { address: string })[] = [
  {
    kind: 'aquarius',
    address: 'CBTGLCDJ2DFOZF7C73ITBACMNX2MFCT3ETJALUSYFACKQBTKIOLXXUQK',
    feeBps: 10n,
  },
  {
    kind: 'soroswap',
    address: 'CBLUZUK66IKB6MT6T65PJTAT5KTII3QUTXP2Y4JPP4HEM6RYGDJ24U4B',
    feeBps: 30n,
  },
]

const SWAP_XLM = '20'
const SWAP_SLIPPAGE_BPS = 100n
const MAX_FEE_XLM = 45
const ALLOWANCE = 2n * UNIT
const ALLOWANCE_LEDGERS = 30 * 17_280
const TERMS = {
  maxAgeS: 900n,
  maxSourceGapBps: 0,
  quoteDepegBps: 100,
  bandBps: 50,
  weekendBandBps: 100,
  maxTradeQuote: UNIT,
  dailyCapQuote: 2n * UNIT,
  keeperShareBps: 1_000,
  keeperCapQuote: UNIT / 20n,
}

const server = new rpc.Server(RPC_URL)
const log = (text: string): void => void process.stdout.write(`${text}\n`)

interface Repair {
  tx: string
  pool: string
  fromBps: number
  toBps: number
  paid: string
  received: string
  bounty: string
}

interface MainnetRecord {
  network: 'mainnet'
  account: string
  wasmHash: string
  contractId?: string
  mandateId?: number
  txs: Record<string, string>
  repairs: Repair[]
}

const account = execFileSync('stellar', ['keys', 'address', KEY_NAME], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'ignore'],
}).trim()
const { values: options } = parseArgs({ options: { send: { type: 'boolean', default: false } } })

const wasm = readFileSync(WASM_PATH)
const wasmHash = createHash('sha256').update(wasm).digest()

function loadRecord(): MainnetRecord {
  if (existsSync(RECORD_PATH)) return JSON.parse(readFileSync(RECORD_PATH, 'utf8')) as MainnetRecord
  return { network: 'mainnet', account, wasmHash: wasmHash.toString('hex'), txs: {}, repairs: [] }
}

const record = loadRecord()
const save = (): void => writeFileSync(RECORD_PATH, `${JSON.stringify(record, null, 2)}\n`)

/** The Stellar CLI signs with the local key, so this program never holds it. */
function sign(tx: Transaction): Transaction {
  const signed = execFileSync(
    'stellar',
    [
      'tx',
      'sign',
      '--quiet',
      '--sign-with-key',
      KEY_NAME,
      '--rpc-url',
      RPC_URL,
      '--network-passphrase',
      PASSPHRASE,
    ],
    { encoding: 'utf8', input: tx.toXDR(), stdio: ['pipe', 'pipe', 'inherit'] },
  ).trim()
  return TransactionBuilder.fromXDR(signed, PASSPHRASE) as Transaction
}

async function build(operations: xdr.Operation[], soroban: boolean): Promise<Transaction> {
  const builder = new TransactionBuilder(await server.getAccount(account), {
    // The inclusion fee is a ceiling; the network charges the market rate.
    fee: String(Number(BASE_FEE) * 1_000),
    networkPassphrase: PASSPHRASE,
  }).setTimeout(120)
  operations.forEach((op) => builder.addOperation(op))
  const tx = builder.build()
  return soroban ? server.prepareTransaction(tx) : tx
}

const costOf = (tx: Transaction): number => Number(tx.fee) / Number(UNIT)

/** Without --send the step is only simulated and the program stops there. */
async function step(name: string, operations: xdr.Operation[], soroban = true) {
  const tx = await build(operations, soroban)
  const cost = costOf(tx)
  log(`${name}: at most ${cost.toFixed(4)} XLM in fees`)
  if (cost > MAX_FEE_XLM) throw new Error(`the fee is above the ${MAX_FEE_XLM} XLM limit`)
  if (!options.send) {
    log('This was a simulation. Add --send to do it.')
    process.exit(0)
  }
  const sent = await server.sendTransaction(sign(tx))
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
    throw new Error(`${name} was not accepted: ${sent.errorResult?.toXDR('base64') ?? sent.status}`)
  }
  const result = await server.pollTransaction(sent.hash, { attempts: 90 })
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`${name} ended as ${result.status}: ${sent.hash}`)
  }
  log(`  done: https://soroscan.io/tx/${sent.hash}`)
  return { hash: sent.hash, value: result.returnValue }
}

const call = (contract: string, method: string, args: xdr.ScVal[]): xdr.Operation =>
  Operation.invokeContractFunction({ contract, function: method, args })

async function read(contract: string, method: string, args: xdr.ScVal[]): Promise<unknown> {
  const tx = new TransactionBuilder(await server.getAccount(account), {
    fee: BASE_FEE,
    networkPassphrase: PASSPHRASE,
  })
    .addOperation(call(contract, method, args))
    .setTimeout(60)
    .build()
  const result = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(result)) throw new Error(`${method}: ${result.error}`)
  if (!result.result) throw new Error(`${method} returned nothing`)
  return scValToNative(result.result.retval)
}

const sac = (asset: Asset): string => asset.contractId(PASSPHRASE)

async function readInteger(contract: string, method: string, args: string[]): Promise<bigint> {
  const value = await read(contract, method, args.map(addr))
  if (typeof value !== 'bigint') throw new Error(`${method} is not an integer`)
  return value
}

async function quoteUsdc(): Promise<bigint> {
  const query = new URLSearchParams({
    source_asset_type: 'native',
    source_amount: SWAP_XLM,
    destination_assets: `USDC:${USDC.getIssuer()}`,
  })
  const response = await fetch(`${HORIZON_URL}/paths/strict-send?${query}`)
  const body: unknown = await response.json()
  const paths = isRecord(body) && isRecord(body._embedded) ? body._embedded.records : undefined
  const direct = (Array.isArray(paths) ? paths : []).find(
    (path: unknown) => isRecord(path) && Array.isArray(path.path) && path.path.length === 0,
  ) as { destination_amount: string } | undefined
  if (!direct) throw new Error('no direct XLM to USDC price')
  return BigInt(direct.destination_amount.replace('.', ''))
}

const units = (raw: bigint): string => `${raw / UNIT}.${(raw % UNIT).toString().padStart(7, '0')}`

async function fundTreasury(): Promise<void> {
  if (record.txs.fund) return
  const least = ((await quoteUsdc()) * (BPS - SWAP_SLIPPAGE_BPS)) / BPS
  log(`swapping ${SWAP_XLM} XLM for at least ${units(least)} USDC`)
  const { hash } = await step(
    'trustlines and USDC',
    [
      Operation.changeTrust({ asset: USDC }),
      Operation.changeTrust({ asset: NGNC }),
      Operation.pathPaymentStrictSend({
        sendAsset: Asset.native(),
        sendAmount: SWAP_XLM,
        destination: account,
        destAsset: USDC,
        destMin: units(least),
        path: [],
      }),
    ],
    false,
  )
  record.txs.fund = hash
  save()
}

async function deploy(): Promise<string> {
  if (!record.txs.upload) {
    const { hash } = await step('upload', [Operation.uploadContractWasm({ wasm })])
    record.txs.upload = hash
    save()
  }
  if (!record.contractId) {
    const { hash, value } = await step('deploy', [
      Operation.createCustomContract({ address: new Address(account), wasmHash }),
    ])
    if (!value) throw new Error(`deploy ${hash} returned no address`)
    record.contractId = Address.fromScVal(value).toString()
    record.txs.deploy = hash
    save()
  }
  return record.contractId
}

async function signMandate(contract: string): Promise<number> {
  if (record.mandateId !== undefined) return record.mandateId
  const mandate: Mandate = {
    ...TERMS,
    treasury: account,
    coin: sac(NGNC),
    quote: sac(USDC),
    fxFeed: { oracle: REFLECTOR_FX, symbol: 'NGN' },
    quoteFeed: { oracle: REFLECTOR_CEX, symbol: 'USDC' },
    crossFeed: undefined,
    venues: POOLS.map(({ kind, address }) => ({ kind, address })),
  }
  const { hash, value } = await step('mandate', [
    call(contract, 'set_mandate', [addr(account), mandateScVal(mandate)]),
  ])
  const id: unknown = value ? scValToNative(value) : undefined
  if (typeof id !== 'number') throw new Error(`mandate ${hash} returned no id`)
  record.mandateId = id
  record.txs.mandate = hash
  save()
  return id
}

async function allow(contract: string): Promise<void> {
  if (record.txs.approve) return
  const { sequence } = await server.getLatestLedger()
  const { hash } = await step('allowance', [
    call(sac(USDC), 'approve', [
      addr(account),
      addr(contract),
      i128(ALLOWANCE),
      u32(sequence + ALLOWANCE_LEDGERS),
    ]),
  ])
  record.txs.approve = hash
  save()
}

async function repair(contract: string, id: number): Promise<void> {
  const statuses = await read(contract, 'status', [u32(id)])
  if (!Array.isArray(statuses)) throw new Error('status is not a list')
  for (const [venueIdx, status] of statuses.map(parseStatus).entries()) {
    const pool = POOLS[venueIdx]
    if (!pool) throw new Error(`the mandate has no pool ${venueIdx}`)
    log(`${pool.kind}: ${status.deviationBps} bps from the naira rate`)
    const [held, allowed] = await Promise.all([
      readInteger(sac(USDC), 'balance', [account]),
      readInteger(sac(USDC), 'allowance', [account, contract]),
    ])
    const fair: Fair = { lo: status.fair, hi: status.fair + 1n }
    const trade = keeperTrade(pool, status.reserves, fair, BigInt(status.bandBps), {
      maxQuote: TERMS.maxTradeQuote,
      quoteAvailable: held < allowed ? held : allowed,
      coinAvailable: 0n,
    })
    if (!trade) {
      log('  nothing to repair')
      continue
    }
    const { edge } = payout(trade, fair, BigInt(TERMS.keeperShareBps), TERMS.keeperCapQuote)
    log(`  ${units(trade.amountIn)} USDC for ${units(trade.amountOut)} NGNC, gain ${units(edge)}`)
    const { hash, value } = await step(`repair ${pool.kind}`, [
      call(
        contract,
        'rebalance',
        rebalanceArgs({
          keeper: account,
          id,
          venueIdx,
          side: trade.side,
          amountIn: trade.amountIn,
          minOut: trade.amountOut,
        }),
      ),
    ])
    if (!value) throw new Error(`repair ${hash} returned no receipt`)
    const receipt = parseReceipt(value)
    log(`  price moved from ${receipt.s0Bps} to ${receipt.s1Bps} bps`)
    record.repairs.push({
      tx: hash,
      pool: pool.address,
      fromBps: Number(receipt.s0Bps),
      toBps: Number(receipt.s1Bps),
      paid: receipt.amountIn.toString(),
      received: receipt.amountOut.toString(),
      bounty: receipt.bounty.toString(),
    })
    save()
  }
}

if (record.account !== account || record.wasmHash !== wasmHash.toString('hex')) {
  throw new Error('deployments/mainnet.json belongs to another account or build')
}
await fundTreasury()
const contract = await deploy()
const mandateId = await signMandate(contract)
await allow(contract)
await repair(contract, mandateId)
log(`contract ${contract}, mandate ${mandateId}`)
