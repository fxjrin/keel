import * as z from 'zod/mini'
import deployments from '../../../deployments/testnet.json'

const tokenSchema = z.object({ code: z.string(), issuer: z.string(), sac: z.string() })

const venueSchema = z.object({
  idx: z.number(),
  kind: z.enum(['aquarius', 'soroswap']),
  address: z.string(),
  feeBps: z.union([z.number(), z.string()]),
})

const mandateSchema = z.object({ id: z.number(), venues: z.array(venueSchema) })

const signedBps = z.string().check(z.regex(/^-?\d+$/))
const units = z.string().check(z.regex(/^\d+$/))

const rebalanceSchema = z.object({
  tx: z.string(),
  side: z.enum(['buy', 'sell']),
  receipt: z.object({
    amountIn: units,
    amountOut: units,
    fair: units,
    s0Bps: signedBps,
    s1Bps: signedBps,
    edge: units,
    bounty: units,
  }),
})

const refusalSchema = z.object({ name: z.string(), tx: z.string(), onChain: z.string() })

const laneSchema = z.object({
  coin: z.string(),
  quote: z.string(),
  fair: z.object({ fx: z.object({ symbol: z.string() }) }),
  aquarius: z.optional(z.object({ address: z.string(), tokens: z.array(z.string()) })),
  soroswap: z.optional(z.object({ pair: z.string(), token0: z.string(), token1: z.string() })),
})

const deploymentsSchema = z.object({
  rpcUrl: z.string(),
  networkPassphrase: z.string(),
  accounts: z.object({ treasury: z.string() }),
  tokens: z.object({ usdc: tokenSchema, eurc: tokenSchema, tbrl: tokenSchema }),
  laneA: laneSchema,
  laneB: laneSchema,
  keel: z.optional(
    z.object({
      contractId: z.string(),
      deployedAtLedger: z.number(),
      mandates: z.optional(
        z.object({ laneA: z.optional(mandateSchema), laneB: z.optional(mandateSchema) }),
      ),
      firstRebalance: z.optional(z.object({ laneBAquarius: z.optional(rebalanceSchema) })),
      rogue: z.optional(z.object({ attempts: z.array(refusalSchema) })),
    }),
  ),
})

type Deployments = z.infer<typeof deploymentsSchema>
type LaneEntry = z.infer<typeof laneSchema>

export type LaneId = 'a' | 'b'

export interface Token {
  code: string
  issuer: string
  sac: string
}

export interface LaneVenue {
  idx: number
  kind: 'aquarius' | 'soroswap'
  address: string
  feeBps: number
  /** The pool's own token order, which its reserve events follow. */
  tokenOrder: readonly [string, string] | null
}

export interface LaneConfig {
  id: LaneId
  coin: Token
  quote: Token
  /** Reflector FX symbol of the currency the coin follows, such as EUR. */
  fxSymbol: string
  mandateId: number | null
  venues: readonly LaneVenue[]
}

export interface RecordedFix {
  tx: string
  side: 'buy' | 'sell'
  amountIn: bigint
  amountOut: bigint
  /** Real rate in quote units per coin, scaled by 1e14. */
  fair: bigint
  /** Treasury gain at the real rate before the keeper bounty, in quote units. */
  edge: bigint
  /** Keeper bounty, in the coin a buy received. */
  bounty: bigint
  beforeBps: number
  afterBps: number
}

export interface Refusal {
  /** The contract error the transaction failed with, such as Overshoot. */
  error: string
  tx: string
}

export interface TestnetConfig {
  rpcUrl: string
  passphrase: string
  treasury: string
  keel: { contractId: string; deployedAtLedger: number } | null
  lanes: Readonly<Record<LaneId, LaneConfig>>
  tokens: readonly Token[]
  /** The first keeper trade on the Lane B Aquarius pool. */
  firstFix: RecordedFix | null
  /** Rule-breaking calls that landed on-chain and failed. */
  refusals: readonly Refusal[]
}

function tokenOrder(lane: LaneEntry, address: string): readonly [string, string] | null {
  const [a, b] = lane.aquarius?.address === address ? lane.aquarius.tokens : []
  if (a && b) return [a, b]
  if (lane.soroswap?.pair === address) return [lane.soroswap.token0, lane.soroswap.token1]
  return null
}

function laneConfig(
  id: LaneId,
  lane: LaneEntry,
  mandate: z.infer<typeof mandateSchema> | undefined,
  tokens: readonly Token[],
): LaneConfig {
  const token = (sac: string): Token =>
    tokens.find((t) => t.sac === sac) ?? { code: sac, issuer: '', sac }
  return {
    id,
    coin: token(lane.coin),
    quote: token(lane.quote),
    fxSymbol: lane.fair.fx.symbol,
    mandateId: mandate?.id ?? null,
    venues: (mandate?.venues ?? []).map((venue) => ({
      idx: venue.idx,
      kind: venue.kind,
      address: venue.address,
      feeBps: Number(venue.feeBps),
      tokenOrder: tokenOrder(lane, venue.address),
    })),
  }
}

function recordedFix(entry: z.infer<typeof rebalanceSchema> | undefined): RecordedFix | null {
  if (!entry) return null
  const { receipt } = entry
  return {
    tx: entry.tx,
    side: entry.side,
    amountIn: BigInt(receipt.amountIn),
    amountOut: BigInt(receipt.amountOut),
    fair: BigInt(receipt.fair),
    edge: BigInt(receipt.edge),
    bounty: BigInt(receipt.bounty),
    beforeBps: Number(receipt.s0Bps),
    afterBps: Number(receipt.s1Bps),
  }
}

export function toTestnetConfig(raw: Deployments): TestnetConfig {
  const tokens = [raw.tokens.usdc, raw.tokens.eurc, raw.tokens.tbrl]
  const mandates = raw.keel?.mandates
  const attempts = raw.keel?.rogue?.attempts ?? []
  return {
    rpcUrl: raw.rpcUrl,
    passphrase: raw.networkPassphrase,
    treasury: raw.accounts.treasury,
    keel: raw.keel
      ? { contractId: raw.keel.contractId, deployedAtLedger: raw.keel.deployedAtLedger }
      : null,
    lanes: {
      a: laneConfig('a', raw.laneA, mandates?.laneA, tokens),
      b: laneConfig('b', raw.laneB, mandates?.laneB, tokens),
    },
    tokens,
    firstFix: recordedFix(raw.keel?.firstRebalance?.laneBAquarius),
    refusals: attempts
      .filter((attempt) => attempt.onChain === 'failed')
      .map((attempt) => ({ error: attempt.name, tx: attempt.tx })),
  }
}

export function parseDeployments(raw: unknown): TestnetConfig | null {
  const parsed = deploymentsSchema.safeParse(raw)
  return parsed.success ? toTestnetConfig(parsed.data) : null
}

/** The testnet setup the scripts wrote, read at build time; null when the file lacks a field. */
export const testnet: TestnetConfig | null = parseDeployments(deployments)
