import { StrKey } from '@stellar/stellar-sdk'
import { loadOrCreateKeys } from './accounts.js'
import { findStandardPool, sortTokens } from './aquarius.js'
import { FAUCET_MAX_PER_CALL, dispenseEurc } from './faucet.js'
import { TOKEN_DECIMALS, formatUnits, parseUnits } from './math.js'
import { ensureFunded, log } from './net.js'
import { ensureTrustlines } from './steps.js'
import { CIRCLE_EURC, CIRCLE_USDC, LANE_A_AQUARIUS_FEE_BPS, SAC } from './testnet.js'

const USAGE = 'usage: pnpm faucet:eurc <G... or C... address> <amount in EURC>'

async function main(): Promise<void> {
  const [to, amountText] = process.argv.slice(2)
  if (!to || !amountText) throw new Error(USAGE)
  if (!StrKey.isValidEd25519PublicKey(to) && !StrKey.isValidContract(to)) {
    throw new Error(`${to} is not a G or C address\n${USAGE}`)
  }
  const amount = parseUnits(amountText, TOKEN_DECIMALS)
  if (amount <= 0n || amount > FAUCET_MAX_PER_CALL) {
    throw new Error(
      `amount must be above 0 and at most ${formatUnits(FAUCET_MAX_PER_CALL, TOKEN_DECIMALS)} EURC`,
    )
  }
  const faucet = loadOrCreateKeys().keys.eurcFaucet
  await ensureFunded(faucet.publicKey())
  await ensureTrustlines(faucet, [CIRCLE_USDC, CIRCLE_EURC])
  const laneA = await findStandardPool(
    faucet.publicKey(),
    sortTokens(SAC.usdc, SAC.eurc),
    LANE_A_AQUARIUS_FEE_BPS,
  )
  const result = await dispenseEurc(faucet, to, amount, laneA ? [laneA.address] : [])
  if (result.topUp) log(`faucet top-up tx ${result.topUp}`)
  log(`sent ${amountText} EURC to ${to} in tx ${result.send}`)
}

await main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
