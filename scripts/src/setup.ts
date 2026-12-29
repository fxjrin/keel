import { publicKeys, loadOrCreateKeys } from './accounts.js'
import { poolPayment } from './aquarius.js'
import { createTxLog, formatDeployment, readDeployment, writeDeployment } from './deployment.js'
import { FAUCET_MAX_PER_CALL, MAX_XLM_PER_EURC } from './faucet.js'
import { setupKeel } from './keel-setup.js'
import { setupLaneA } from './lane-a.js'
import { setupLaneB, tbrlAsset } from './lane-b.js'
import { PRICE_DECIMALS, SOROSWAP_FEE_BPS, TOKEN_DECIMALS, UNIT } from './math.js'
import { ensureFunded, log, sacAsset, server } from './net.js'
import { type Context, ensureTrustlines, ensureUsdc } from './steps.js'
import {
  AQUARIUS_API,
  AQUARIUS_ROUTER,
  CIRCLE_EURC,
  CIRCLE_USDC,
  NETWORK_PASSPHRASE,
  REFLECTOR_CEX,
  REFLECTOR_FX,
  REFLECTOR_RESOLUTION_SECONDS,
  RPC_URL,
  SAC,
  SOROSWAP_FACTORY,
  SOROSWAP_ROUTER,
  TBRL_CODE,
} from './testnet.js'

const USDC_INVENTORY = { treasury: 1_000n * UNIT, noise: 500n * UNIT }

async function prepareAccounts(ctx: Context): Promise<void> {
  const { keys, txs } = ctx
  const roles = Object.entries(keys)
  log('funding accounts with friendbot where needed')
  const funded = await Promise.all(roles.map(([, key]) => ensureFunded(key.publicKey())))
  roles.forEach(([role], i) => txs.record(`fund.${role}`, funded[i]))

  const tbrl = tbrlAsset(keys.tbrlIssuer.publicKey())
  const common = [CIRCLE_USDC, CIRCLE_EURC, tbrl]
  const holders = [
    ['deployer', keys.deployer, [...common, ctx.payment.asset]],
    ['treasury', keys.treasury, common],
    ['noise', keys.noise, common],
    ['keeperHosted', keys.keeperHosted, common],
    ['eurcFaucet', keys.eurcFaucet, [CIRCLE_USDC, CIRCLE_EURC]],
  ] as const
  log('adding trustlines')
  const trusted = await Promise.all(holders.map(([, key, assets]) => ensureTrustlines(key, assets)))
  holders.forEach(([role], i) => txs.record(`trust.${role}`, trusted[i]))

  const [treasuryUsdc, noiseUsdc] = await Promise.all([
    ensureUsdc(keys.treasury, USDC_INVENTORY.treasury),
    ensureUsdc(keys.noise, USDC_INVENTORY.noise),
  ])
  txs.record('usdc.treasury', treasuryUsdc)
  txs.record('usdc.noise', noiseUsdc)
}

async function main(): Promise<void> {
  const { keys, created } = loadOrCreateKeys()
  if (created.length > 0) log(`generated keys for ${created.join(', ')} in .env.local`)
  const accounts = publicKeys(keys)
  const stored = readDeployment()
  const previous = stored.accounts?.deployer === accounts.deployer ? stored : {}
  const txs = createTxLog(previous.txs ?? {})
  writeDeployment({
    network: 'testnet',
    rpcUrl: RPC_URL,
    networkPassphrase: NETWORK_PASSPHRASE,
    accounts,
    txs: txs.all(),
  })

  txs.record('fund.deployer', await ensureFunded(accounts.deployer))
  const caller = accounts.deployer
  const payment = await poolPayment(caller)
  const ctx: Context = {
    keys,
    caller,
    payment: { ...payment, asset: await sacAsset(caller, payment.token) },
    previous,
    txs,
  }
  await prepareAccounts(ctx)
  const laneB = await setupLaneB(ctx)
  const laneA = await setupLaneA(ctx)
  const { sequence } = await server.getLatestLedger()
  const tbrl = tbrlAsset(accounts.tbrlIssuer)
  writeDeployment({
    updatedAtLedger: sequence,
    accounts,
    tokens: {
      decimals: TOKEN_DECIMALS,
      xlm: { sac: SAC.xlm },
      usdc: { code: CIRCLE_USDC.code, issuer: CIRCLE_USDC.issuer, sac: SAC.usdc },
      eurc: { code: CIRCLE_EURC.code, issuer: CIRCLE_EURC.issuer, sac: SAC.eurc },
      aqua: { code: ctx.payment.asset.code, issuer: ctx.payment.asset.issuer, sac: payment.token },
      tbrl: { code: TBRL_CODE, issuer: tbrl.issuer, sac: tbrl.contractId(NETWORK_PASSPHRASE) },
    },
    reflector: {
      fx: REFLECTOR_FX,
      cex: REFLECTOR_CEX,
      decimals: PRICE_DECIMALS,
      resolutionSeconds: REFLECTOR_RESOLUTION_SECONDS,
    },
    aquarius: { router: AQUARIUS_ROUTER, findPathApi: AQUARIUS_API, poolPayment: payment },
    eurcFaucet: {
      account: accounts.eurcFaucet,
      maxPerCall: FAUCET_MAX_PER_CALL,
      maxXlmPerEurc: Number(MAX_XLM_PER_EURC),
      topUpRoute: 'Aquarius find-path from XLM, never through Keel venues',
    },
    soroswap: {
      router: SOROSWAP_ROUTER,
      factory: SOROSWAP_FACTORY,
      feeBps: Number(SOROSWAP_FEE_BPS),
    },
    laneA,
    laneB,
    txs: txs.all(),
  })
  // a keel record left by another deployer's keys is never reused
  const keel = await setupKeel({
    keys,
    deployment: { ...readDeployment(), keel: previous.keel },
    txs,
  })
  writeDeployment({ keel, txs: txs.all() })
  await formatDeployment()
  log('wrote deployments/testnet.json')
}

await main()
