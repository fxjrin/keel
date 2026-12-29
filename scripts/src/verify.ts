import { createHash } from 'node:crypto'
import { BASE_FEE, Operation, TransactionBuilder, rpc } from '@stellar/stellar-sdk'
import mainnet from '../../deployments/mainnet.json' with { type: 'json' }
import deployment from '../../deployments/testnet.json' with { type: 'json' }
import { fixProblems, parseCall, refusalProblems } from './horizon-proof.js'
import {
  type RebalanceCall,
  contractErrorCode,
  errorName,
  readStatus,
  rebalanceArgs,
} from './keel.js'
import { log, server } from './net.js'
import { HORIZON_URL, NETWORK_PASSPHRASE } from './testnet.js'

const { keel, accounts } = deployment
const MAINNET_HORIZON_URL = 'https://horizon.stellar.org'
const MAINNET_RPC_URL = process.env.KEEL_MAINNET_RPC_URL ?? 'https://mainnet.sorobanrpc.com'
const TX_TIMEOUT_SECONDS = 120
const TRY_AMOUNT = 1_000_000n

interface Check {
  claim: string
  run: () => Promise<string[]>
}

async function horizonCall(hash: string, horizon = HORIZON_URL) {
  const response = await fetch(`${horizon}/transactions/${hash}/operations`)
  if (!response.ok) throw new Error(`Horizon answered ${response.status} for ${hash}`)
  return parseCall(await response.json())
}

async function codeProblems(rpcServer: rpc.Server, contract: string): Promise<string[]> {
  const wasm = await rpcServer.getContractWasmByContractId(contract)
  const hash = createHash('sha256').update(wasm).digest('hex')
  return hash === keel.wasmHash ? [] : [`the deployed code hashes to ${hash}`]
}

const fixChecks: Check[] = Object.values(keel.firstRebalance).map((fix) => ({
  claim: `fix ${fix.tx.slice(0, 8)}: the keeper trade went through and every payment matches its receipt`,
  run: async () => {
    const mandate = Object.values(keel.mandates).find((m) => m.id === fix.mandateId)
    const pool = mandate?.venues[fix.venueIdx]
    if (!pool) return [`mandate ${fix.mandateId} has no pool ${fix.venueIdx}`]
    return fixProblems(await horizonCall(fix.tx), {
      keel: keel.contractId,
      treasury: accounts.treasury,
      pool: pool.address,
      paysPoolDirectly: pool.kind === 'soroswap',
      keeper: fix.keeper,
      mandateId: fix.mandateId,
      venueIdx: fix.venueIdx,
      amountIn: BigInt(fix.receipt.amountIn),
      amountOut: BigInt(fix.receipt.amountOut),
      bounty: BigInt(fix.receipt.bounty),
    })
  },
}))

const mainnetChecks: Check[] = [
  {
    claim: 'mainnet: the contract runs the same code',
    run: () => codeProblems(new rpc.Server(MAINNET_RPC_URL), mainnet.contractId),
  },
  ...mainnet.repairs.map((repair, venueIdx) => ({
    claim: `mainnet repair ${repair.tx.slice(0, 8)}: every payment matches its receipt`,
    run: async () =>
      fixProblems(await horizonCall(repair.tx, MAINNET_HORIZON_URL), {
        keel: mainnet.contractId,
        treasury: mainnet.account,
        pool: repair.pool,
        paysPoolDirectly: venueIdx === 1,
        keeper: mainnet.account,
        mandateId: mainnet.mandateId,
        venueIdx,
        amountIn: BigInt(repair.paid),
        amountOut: BigInt(repair.received),
        bounty: BigInt(repair.bounty),
      }),
  })),
]

const refusalChecks: Check[] = keel.rogue.attempts.map((attempt) => ({
  claim: `refusal ${attempt.tx.slice(0, 8)} (${attempt.name}): failed on the ledger and moved nothing`,
  run: async () =>
    refusalProblems(await horizonCall(attempt.tx), {
      keel: keel.contractId,
      keeper: attempt.call.keeper,
      mandateId: attempt.call.id,
      venueIdx: attempt.call.venueIdx,
      side: attempt.call.side === 'buy' ? 0 : 1,
      amountIn: BigInt(attempt.call.amountIn),
    }),
}))

/** The contract's answer to a trade right now; simulated, so nothing is signed or sent. */
async function answerNow(call: RebalanceCall): Promise<string> {
  const tx = new TransactionBuilder(await server.getAccount(call.keeper), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: keel.contractId,
        function: 'rebalance',
        args: rebalanceArgs(call),
      }),
    )
    .setTimeout(TX_TIMEOUT_SECONDS)
    .build()
  const simulation = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationError(simulation)) return 'accepted'
  const code = contractErrorCode(simulation.error)
  return code === undefined ? (simulation.error.split('\n')[0] ?? 'unknown') : errorName(code)
}

const tryNow = (id: number, side: RebalanceCall['side']): Promise<string> =>
  answerNow({
    keeper: accounts.keeperHosted,
    id,
    venueIdx: 0,
    side,
    amountIn: TRY_AMOUNT,
    minOut: 1n,
  })

async function staleProblems(): Promise<string[]> {
  const answer = await tryNow(keel.mandates.staleDemo.id, 'buy')
  return answer === 'StaleOracle' ? [] : [`the contract answered ${answer}`]
}

async function wrongWayProblems(): Promise<string[]> {
  const { id } = keel.mandates.laneB
  const [pool] = await readStatus(accounts.treasury, keel.contractId, id)
  if (!pool) return ['the contract listed no pool']
  const answer = await tryNow(id, pool.deviationBps < 0n ? 'sell' : 'buy')
  return ['InsideBand', 'WrongSide'].includes(answer) ? [] : [`the contract answered ${answer}`]
}

const checks: Check[] = [
  {
    claim: `deployed code is ${keel.wasmHash.slice(0, 8)}`,
    run: () => codeProblems(server, keel.contractId),
  },
  ...fixChecks,
  ...refusalChecks,
  ...mainnetChecks,
  { claim: 'live: a trade on an old price is refused right now', run: staleProblems },
  { claim: 'live: a trade away from the fair price is refused right now', run: wrongWayProblems },
]

async function problemsOf(check: Check): Promise<string[]> {
  try {
    return await check.run()
  } catch (error) {
    return [
      `could not check: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`,
    ]
  }
}

log(`Keel ${keel.contractId} on testnet, ${mainnet.contractId} on mainnet`)
const results = await Promise.all(checks.map(problemsOf))
results.forEach((problems, i) => {
  log(`${problems.length === 0 ? 'ok  ' : 'FAIL'} ${checks[i]!.claim}`)
  problems.forEach((problem) => log(`       ${problem}`))
})
const passed = results.filter((problems) => problems.length === 0).length
log(`${passed} of ${results.length} ledger claims hold`)
if (passed !== results.length) process.exitCode = 1
