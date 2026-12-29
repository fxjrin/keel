import { rpc } from '@stellar/stellar-sdk'
import type { Chain } from './chain.js'
import { parseCli } from './cli.js'
import { DEPLOYMENT_FILE, readDeployment } from './config.js'
import { KEEPER_FILE, SECRET_VAR, loadKeeperKey, prepareAccount } from './identity.js'
import { createKeeper } from './keeper.js'

const out = (line: string): void => {
  process.stdout.write(`${line}\n`)
}

async function main(): Promise<void> {
  const options = parseCli(process.argv.slice(2))
  const deployment = readDeployment()
  if (!deployment.keel) {
    throw new Error(`no keel contract and mandates in ${DEPLOYMENT_FILE} yet; deploy keel first`)
  }
  const chain: Chain = {
    server: new rpc.Server(deployment.rpcUrl),
    networkPassphrase: deployment.networkPassphrase,
  }
  const { keypair, source } = loadKeeperKey()
  const account = keypair.publicKey()
  if (source === 'env') {
    out(`keeper ${account} from ${SECRET_VAR}`)
  } else {
    out(`keeper ${account} (${source === 'new' ? 'new key saved to' : 'key from'} ${KEEPER_FILE})`)
    await prepareAccount(chain, keypair, deployment.bountyAssets, out)
  }
  const mandateIds = options.mandates.length > 0 ? options.mandates : deployment.keel.mandates
  out(
    `bounties land in ${account}: the coin on buys, the quote on sells ` +
      `(https://testnet.soroscan.io/account/${account})`,
  )
  out(
    `watching mandates ${mandateIds.join(', ')} on keel ${deployment.keel.contract}, ` +
      `acting ${options.delayLedgers} ledgers after a venue leaves its band`,
  )
  const keeper = createKeeper({
    chain,
    keypair,
    keel: deployment.keel.contract,
    mandateIds,
    delayLedgers: options.delayLedgers,
    log: out,
  })
  if (options.once) {
    await keeper.tick()
    return
  }
  const stop = new AbortController()
  process.once('SIGINT', () => stop.abort())
  process.once('SIGTERM', () => stop.abort())
  await keeper.run(stop.signal)
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
