import { loadOrCreateKeys, publicKeys } from './accounts.js'
import { createTxLog, formatDeployment, readDeployment, writeDeployment } from './deployment.js'
import { runCli } from './demo.js'
import { setupKeel } from './keel-setup.js'
import { log } from './net.js'

/** Deploys keel and its mandates over lanes that setup:testnet already built. */
async function main(): Promise<void> {
  const { keys } = loadOrCreateKeys()
  const deployment = readDeployment()
  if (deployment.accounts?.deployer !== publicKeys(keys).deployer) {
    throw new Error('deployments/testnet.json belongs to other keys; run pnpm setup:testnet first')
  }
  const txs = createTxLog(deployment.txs ?? {})
  const keel = await setupKeel({ keys, deployment, txs })
  writeDeployment({ keel, txs: txs.all() })
  await formatDeployment()
  log('wrote deployments/testnet.json')
}

await runCli(main)
