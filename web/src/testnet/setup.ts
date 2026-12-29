import { Asset, rpc } from '@stellar/stellar-sdk'
import type { Chain, VenueRef } from '@keel/keeper/browser'
import deployments from '../../../deployments/testnet.json'

const { keel, laneB, tokens, reflector } = deployments

export const KEEL = keel.contractId
export const DEMO_TREASURY = deployments.accounts.treasury
export const PASSPHRASE = deployments.networkPassphrase
export const FRIENDBOT_URL = 'https://friendbot.stellar.org'

export const COIN = { code: tokens.tbrl.code, issuer: tokens.tbrl.issuer, sac: tokens.tbrl.sac }
export const QUOTE = { code: tokens.usdc.code, issuer: tokens.usdc.issuer, sac: tokens.usdc.sac }
export const COIN_ASSET = new Asset(COIN.code, COIN.issuer)
export const QUOTE_ASSET = new Asset(QUOTE.code, QUOTE.issuer)

export const FX_FEED = { oracle: reflector.fx, symbol: laneB.fair.fx.symbol }
export const QUOTE_FEED = { oracle: reflector.cex, symbol: laneB.fair.quote.symbol }

/** The mandate of the demo treasury, which anyone may keep. */
export const DEMO_MANDATE_ID = keel.mandates.laneB.id

/** The smallest fee among the pools, which bounds the reward a keeper may be offered. */
export const POOL_FEE_BPS = Math.min(...keel.mandates.laneB.venues.map((v) => Number(v.feeBps)))

export const VENUES: readonly VenueRef[] = [
  { kind: 'aquarius', address: laneB.aquarius.address },
  { kind: 'soroswap', address: laneB.soroswap.pair },
]

export const AQUARIUS = {
  router: deployments.aquarius.router,
  poolIndex: Uint8Array.from(laneB.aquarius.index.match(/../g) ?? [], (byte) => parseInt(byte, 16)),
  tokens: laneB.aquarius.tokens,
}
export const SOROSWAP_ROUTER = deployments.soroswap.router

export const chain: Chain = {
  server: new rpc.Server(deployments.rpcUrl),
  networkPassphrase: PASSPHRASE,
}
