import { join } from 'node:path'
import { Asset, nativeToScVal, rpc, type xdr } from '@stellar/stellar-sdk'
import { loadConfig } from './config.js'
import { type Json, toJson } from './json.js'
import { readLayout, reflectorAsset } from './reads.js'
import { type Reader, read } from './rpc.js'
import { SYMBOLS } from './sampler.js'
import { writeJson } from './store.js'
import {
  FEED_CONTRACTS,
  type Feed,
  SOROSWAP_FACTORY,
  TOKENS,
  type Token,
  VENUES,
  type Venue,
  type VenueKind,
  isConstantProduct,
} from './venues.js'

const AQUARIUS_POOL_TYPES: Record<VenueKind, string | null> = {
  'aquarius-cp': 'constant_product',
  'aquarius-stable': 'stable',
  'aquarius-concentrated': 'concentrated',
  soroswap: null,
}

interface ReadProof {
  contract: string
  method: string
  args: Json[]
  result: Json
}

const config = loadConfig()
const server = new rpc.Server(config.rpcUrl)
const reader: Reader = {
  server,
  networkPassphrase: config.networkPassphrase,
  source: config.reader,
}

async function proof(
  contract: string,
  method: string,
  args: xdr.ScVal[] = [],
  shown: Json[] = [],
): Promise<ReadProof> {
  try {
    return {
      contract,
      method,
      args: shown,
      result: toJson(await read(reader, contract, method, args)),
    }
  } catch (error: unknown) {
    return {
      contract,
      method,
      args: shown,
      result: `error: ${error instanceof Error ? error.message : error}`,
    }
  }
}

const ok = (p: ReadProof): boolean =>
  !(typeof p.result === 'string' && p.result.startsWith('error:'))

async function verifyFeed(feed: Feed) {
  const contract = FEED_CONTRACTS[feed]
  const reads = await Promise.all([
    proof(contract, 'decimals'),
    proof(contract, 'resolution'),
    proof(contract, 'base'),
    proof(contract, 'assets'),
    ...SYMBOLS[feed].map((symbol) =>
      proof(contract, 'lastprice', [reflectorAsset(symbol)], [['Other', symbol]]),
    ),
  ])
  const missing = reads.filter((p) => p.method === 'lastprice' && (p.result === null || !ok(p)))
  return {
    feed,
    contract,
    verified: reads.every(ok) && missing.length === 0 && reads[0]?.result === 14,
    reads,
  }
}

interface HorizonAccount {
  home_domain?: string
}

async function issuerDomain(issuer: string | null): Promise<string | null> {
  if (issuer === null) return null
  const response = await fetch(`${config.horizonUrl}/accounts/${issuer}`)
  if (!response.ok) return null
  return ((await response.json()) as HorizonAccount).home_domain ?? null
}

async function verifyToken(key: string, token: Token) {
  const asset = token.issuer === null ? Asset.native() : new Asset(token.code, token.issuer)
  const sac = asset.contractId(config.networkPassphrase)
  const reads = await Promise.all([
    proof(token.contract, 'name'),
    proof(token.contract, 'symbol'),
    proof(token.contract, 'decimals'),
  ])
  const domain = await issuerDomain(token.issuer)
  const expectedName = token.issuer === null ? 'native' : `${token.code}:${token.issuer}`
  return {
    key,
    code: token.code,
    issuer: token.issuer,
    contract: token.contract,
    decimals: token.decimals,
    issuer_home_domain: domain,
    verified:
      sac === token.contract &&
      reads[0]?.result === expectedName &&
      reads[2]?.result === token.decimals &&
      domain === token.homeDomain,
    checks: {
      sac_contract_from_asset: sac,
      sac_matches: sac === token.contract,
      home_domain_matches: domain === token.homeDomain,
    },
    reads,
  }
}

const tokenCode = (contract: string): string =>
  Object.values(TOKENS).find((t) => t.contract === contract)?.code ?? contract

async function verifyVenue(venue: Venue) {
  const layout = await readLayout(reader, venue)
  const reads =
    venue.kind === 'soroswap'
      ? await Promise.all([
          proof(venue.contract, 'token_0'),
          proof(venue.contract, 'token_1'),
          proof(venue.contract, 'get_reserves'),
          proof(
            SOROSWAP_FACTORY,
            'get_pair',
            layout.tokens.map((t) => nativeToScVal(t, { type: 'address' })),
            layout.tokens,
          ),
        ])
      : await Promise.all([
          proof(venue.contract, 'get_tokens'),
          proof(venue.contract, 'get_reserves'),
          proof(venue.contract, 'get_info'),
          proof(venue.contract, 'get_fee_fraction'),
          proof(venue.contract, 'get_protocol_fee_fraction'),
        ])
  const coin = TOKENS[venue.coin].contract
  const quote = TOKENS[venue.quote].contract
  const factoryMatch =
    venue.kind !== 'soroswap' ||
    reads.find((p) => p.method === 'get_pair')?.result === venue.contract
  const info = reads.find((p) => p.method === 'get_info')?.result
  const poolType =
    info && typeof info === 'object' && !Array.isArray(info) ? (info.pool_type ?? null) : null
  const typeMatch = poolType === AQUARIUS_POOL_TYPES[venue.kind]
  return {
    id: venue.id,
    label: venue.label,
    kind: venue.kind,
    contract: venue.contract,
    verified:
      reads.every(ok) &&
      layout.tokens.includes(coin) &&
      layout.tokens.includes(quote) &&
      factoryMatch &&
      typeMatch,
    coin: tokenCode(coin),
    quote: tokenCode(quote),
    token_order: layout.tokens.map(tokenCode),
    token_contracts: layout.tokens,
    fee_bps: layout.feeBps,
    protocol_fee_share_bps: layout.protocolShareBps,
    pool_type: poolType ?? 'soroswap_pair',
    traded_by_keel: isConstantProduct(venue.kind),
    reads,
  }
}

const latest = await server.getLatestLedger()
const [fx, cex] = await Promise.all([verifyFeed('fx'), verifyFeed('cex')])
const tokens = await Promise.all(Object.entries(TOKENS).map(([key, t]) => verifyToken(key, t)))
const venues = await Promise.all(VENUES.map(verifyVenue))

const flags = [
  'AQUA has no Reflector CEX price (lastprice returns null), so Aquarius AQUA/NGNC has no fair price.',
  'sUSD (synt.tech) has no Reflector feed; the desk values it at 1 USD. Aquarius stable pool quotes 1 sUSD at about 0.99 USDC.',
  'GBPC is issued by mirrasets.com (a mirror asset), not a fiat issuer; its Aquarius pool emitted no events in the backfill window.',
  'Soroswap NGNC/XLM (CDDEKHF7...) is not in the plan; found with factory get_pair(NGNC, XLM) and added.',
  'Aquarius concentrated and stable pools are priced by two-sided estimate_swap quotes and are never traded by Keel.',
]

await writeJson(join(config.evidenceDir, 'mainnet-venues.json'), {
  generated_at: new Date().toISOString(),
  network: 'mainnet',
  rpc: config.rpcUrl,
  horizon: config.horizonUrl,
  ledger: latest.sequence,
  all_verified: [fx, cex, ...tokens, ...venues].every((x) => x.verified),
  flags,
  reflector: { fx, cex },
  soroswap_factory: SOROSWAP_FACTORY,
  tokens,
  venues,
})

for (const item of [fx, cex])
  process.stdout.write(`${item.feed} ${item.contract}: ${item.verified}\n`)
for (const t of tokens) process.stdout.write(`${t.key} ${t.contract}: ${t.verified}\n`)
for (const v of venues) process.stdout.write(`${v.id} ${v.contract}: ${v.verified}\n`)
