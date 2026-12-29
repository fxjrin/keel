import {
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  rpc,
  xdr,
} from '@stellar/stellar-sdk'
import {
  type Swap,
  band,
  crossesFair,
  executesInsideBand,
  offFair,
  swap,
  tradeToSpot,
} from './cp.js'
import { publicKeys } from './accounts.js'
import { writeDeployment } from './deployment.js'
import { type Demo, laneMandate, loadDemo, recordKeel, runCli, venueViews } from './demo.js'
import {
  type RebalanceCall,
  contractErrorCode,
  errorName,
  mandateKey,
  readMandateCaps,
  rebalanceArgs,
  stateKey,
} from './keel.js'
import { type KeeperPlan, planRebalance } from './keeper-plan.js'
import { UNIT } from './math.js'
import { type Landed, ensureFunded, landed, log, server, submit } from './net.js'
import { type NoiseTrade, moveVenue } from './noise-trader.js'
import { NETWORK_PASSPHRASE } from './testnet.js'

const TX_TIMEOUT_SECONDS = 120
// failing paths do no more work than the probe; the margin covers a busier ledger
const RESOURCE_MULTIPLIER = 2
const EXTRA_READ_BYTES = 4_096
const WRONG_SIDE_COIN = 100n * UNIT
// margin in bps that keeps the pool clear of both window edges below
const WINDOW_MARGIN_BPS = 20n

type AttemptName = 'WrongSide' | 'Overshoot' | 'ExecutionOutsideBand' | 'StaleOracle'

interface Attempt {
  name: AttemptName
  why: string
  call: RebalanceCall
  extraKeys: xdr.LedgerKey[]
}

interface AttemptResult {
  name: AttemptName
  why: string
  simulated: string
  tx: string | undefined
  ledger: number | undefined
  onChain: 'failed' | 'succeeded' | 'not submitted'
  onChainError: string | undefined
  call: RebalanceCall
}

interface Footprint {
  data: xdr.SorobanTransactionData
  minResourceFee: bigint
}

async function simulate(source: string, contract: string, call: RebalanceCall) {
  const tx = new TransactionBuilder(await server.getAccount(source), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract,
        function: 'rebalance',
        args: rebalanceArgs(call),
      }),
    )
    .setTimeout(TX_TIMEOUT_SECONDS)
    .build()
  return server.simulateTransaction(tx)
}

/**
 * Simulates the keeper's valid trade on the same venue. Every rogue attempt reads a subset of
 * what that trade reads before it fails, so its footprint lets the failures land on chain.
 */
async function probe(demo: Demo, plan: KeeperPlan): Promise<Footprint> {
  const keeper = demo.keys.keeperHosted.publicKey()
  const call: RebalanceCall = {
    keeper,
    id: plan.mandateId,
    venueIdx: plan.view.idx,
    side: plan.trade.side,
    amountIn: plan.trade.amountIn,
    minOut: plan.trade.amountOut,
  }
  const simulation = await simulate(keeper, demo.contract, call)
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(
      `the keeper trade used for the footprint fails: ${simulation.error.split('\n')[0]}`,
    )
  }
  return {
    data: simulation.transactionData.build(),
    minResourceFee: BigInt(simulation.minResourceFee),
  }
}

const sourceAuth = (contract: string, call: RebalanceCall): xdr.SorobanAuthorizationEntry =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(contract).toScAddress(),
          functionName: 'rebalance',
          args: rebalanceArgs(call),
        }),
      ),
      subInvocations: [],
    }),
  })

const accountKey = (account: string): xdr.LedgerKey =>
  xdr.LedgerKey.account(
    new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(account).xdrAccountId() }),
  )

/** Builds the attempt with a precomputed footprint, so it is submitted and fails in a ledger. */
async function landFailure(
  demo: Demo,
  rogue: Keypair,
  attempt: Attempt,
  footprint: Footprint,
): Promise<Landed> {
  const resources = footprint.data.resources
  const data = new SorobanDataBuilder(footprint.data)
    .appendFootprint([...attempt.extraKeys, accountKey(rogue.publicKey())], [])
    .setResources(
      resources.instructions * RESOURCE_MULTIPLIER,
      resources.diskReadBytes + EXTRA_READ_BYTES,
      resources.writeBytes,
    )
    .setResourceFee(footprint.minResourceFee * BigInt(RESOURCE_MULTIPLIER))
    .build()
  const account = await server.getAccount(rogue.publicKey())
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .setSorobanData(data)
    .addOperation(
      Operation.invokeContractFunction({
        contract: demo.contract,
        function: 'rebalance',
        args: rebalanceArgs(attempt.call),
        auth: [sourceAuth(demo.contract, attempt.call)],
      }),
    )
    .setTimeout(TX_TIMEOUT_SECONDS)
    .build()
  tx.sign(rogue)
  return landed(await submit(tx))
}

/** The contract error a landed transaction reports in its diagnostic events, if it kept them. */
function landedError(result: Landed): string | undefined {
  const events = result.diagnosticEventsXdr ?? []
  for (const event of events) {
    const body = event.event.body
    if (body.type !== 'v0') continue
    for (const value of [...body.v0.topics, body.v0.data]) {
      if (value.type === 'scvError' && value.error.type === 'sceContract') {
        return errorName(value.error.contractCode)
      }
    }
  }
  return undefined
}

async function run(
  demo: Demo,
  rogue: Keypair,
  attempt: Attempt,
  plan: KeeperPlan,
): Promise<AttemptResult> {
  const simulation = await simulate(rogue.publicKey(), demo.contract, attempt.call)
  if (!rpc.Api.isSimulationError(simulation)) {
    throw new Error(`${attempt.name}: the contract would accept this trade; refusing to submit it`)
  }
  const code = contractErrorCode(simulation.error)
  const simulated =
    code === undefined ? (simulation.error.split('\n')[0] ?? 'unknown') : errorName(code)
  log(`rogue ${attempt.name}: ${attempt.why}`)
  log(`  simulated: ${simulated}`)
  const base = { name: attempt.name, why: attempt.why, simulated, call: attempt.call }
  if (simulated !== attempt.name) {
    return {
      ...base,
      tx: undefined,
      ledger: undefined,
      onChain: 'not submitted',
      onChainError: undefined,
    }
  }
  const result = await landFailure(demo, rogue, attempt, await probe(demo, plan))
  const onChain = result.status === rpc.Api.GetTransactionStatus.FAILED ? 'failed' : 'succeeded'
  const onChainError = landedError(result)
  log(
    `  tx ${result.txHash} ${onChain} in ledger ${result.ledger}${onChainError ? ` with ${onChainError}` : ''}`,
  )
  return { ...base, tx: result.txHash, ledger: result.ledger, onChain, onChainError }
}

/**
 * Puts the venue where all four refusals can be shown at once: far enough below the band that
 * a real keeper trade exists (its footprint is reused), close enough that a buy all the way to
 * fair still averages worse than the band edge.
 */
async function positionVenue(demo: Demo, venueIdx: number): Promise<NoiseTrade | undefined> {
  const view = (await venueViews(demo, 'b'))[venueIdx]
  if (!view) throw new Error(`lane b has no venue ${venueIdx}`)
  const edge = BigInt(view.status.bandBps) + view.venue.feeBps
  const target = (3n * edge) / 2n
  const now = -view.status.deviationBps
  if (now >= edge + WINDOW_MARGIN_BPS && now <= 2n * edge - WINDOW_MARGIN_BPS) return undefined
  log(`moving lane b venue ${venueIdx} to ${target} bps below fair first`)
  return moveVenue(demo, 'b', venueIdx, offFair(view.status.fair, target, 'below'))
}

function attempts(demo: Demo, plan: KeeperPlan, rogue: string, maxTrade: bigint): Attempt[] {
  const { view, fair, mandateId } = plan
  const { reserves } = view.status
  const venue = view.venue
  const edges = band(fair, BigInt(view.status.bandBps))
  const buy = (amountIn: bigint, trade: Swap): RebalanceCall => ({
    keeper: rogue,
    id: mandateId,
    venueIdx: view.idx,
    side: 'buy',
    amountIn,
    minOut: trade.amountOut,
  })
  const past = tradeToSpot(venue, reserves, offFair(fair.lo, 20n, 'above'))
  const toFair = tradeToSpot(venue, reserves, fair.lo)
  if (!past || !toFair) throw new Error('the venue already sits at fair')
  const landing = swap(venue, reserves, 'buy', toFair.amountIn - 1n)
  if (!crossesFair(past.after, fair, 'buy') || past.amountIn > maxTrade) {
    throw new Error('no buy within the trade cap crosses fair from here')
  }
  if (executesInsideBand(landing, edges)) {
    throw new Error(
      'a buy to fair still executes inside the band; move the venue closer to the band',
    )
  }
  const staleId = demo.mandateId('staleDemo')
  return [
    {
      name: 'WrongSide',
      why: `sells ${WRONG_SIDE_COIN} coin units while the pool sits below the band`,
      call: {
        keeper: rogue,
        id: mandateId,
        venueIdx: view.idx,
        side: 'sell',
        amountIn: WRONG_SIDE_COIN,
        minOut: 1n,
      },
      extraKeys: [],
    },
    {
      name: 'Overshoot',
      why: `buys ${past.amountIn} quote units, which would leave the pool 20 bps above fair`,
      call: buy(past.amountIn, past),
      extraKeys: [],
    },
    {
      name: 'ExecutionOutsideBand',
      why: `buys ${landing.amountIn} quote units up to fair, averaging worse than the band edge`,
      call: buy(landing.amountIn, landing),
      extraKeys: [],
    },
    {
      name: 'StaleOracle',
      why: `trades on mandate ${staleId}, whose max_age_s of 1 makes every Reflector tick stale`,
      call: { ...buy(plan.trade.amountIn, plan.trade), id: staleId },
      extraKeys: [mandateKey(demo.contract, staleId), stateKey(demo.contract, staleId)],
    },
  ]
}

async function main(): Promise<void> {
  const demo = loadDemo()
  const rogue = demo.keys.rogue
  demo.txs.record('fund.rogue', await ensureFunded(rogue.publicKey()))
  writeDeployment({ accounts: publicKeys(demo.keys) })
  const venueIdx = 0
  const noise = await positionVenue(demo, venueIdx)
  const plan = await planRebalance(demo, 'b', venueIdx)
  if (!plan) throw new Error('lane b has no valid keeper trade to borrow a footprint from')
  const caps = await readMandateCaps(demo.caller, demo.contract, demo.mandateId(laneMandate('b')))
  log(
    `rogue keeper ${rogue.publicKey()} against keel ${demo.contract}: lane b venue ${venueIdx} ` +
      `at ${plan.view.status.deviationBps} bps, band ${plan.view.status.bandBps} bps`,
  )
  let results: AttemptResult[] = []
  for (const attempt of attempts(demo, plan, rogue.publicKey(), caps.maxTradeQuote)) {
    const result = await run(demo, rogue, attempt, plan)
    results = [...results, result]
  }
  const { sequence } = await server.getLatestLedger()
  await recordKeel('rogue', () => ({
    keeper: rogue.publicKey(),
    ledger: sequence,
    lane: 'b',
    venueIdx,
    venue: plan.view.venue.address,
    deviationBps: plan.view.status.deviationBps,
    bandBps: plan.view.status.bandBps,
    noise,
    attempts: results,
  }))
  const landedCount = results.filter((r) => r.onChain === 'failed').length
  log(`${landedCount} of ${results.length} refusals landed on chain as failed transactions`)
  if (results.some((r) => r.simulated !== r.name || r.onChain === 'succeeded')) process.exitCode = 1
}

await runCli(main)
