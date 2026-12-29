import type { Page } from '@playwright/test'
import {
  Networks,
  type Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk'
import deployments from '../../deployments/testnet.json' with { type: 'json' }

// Mocked Soroban RPC for the lane and mandate pages: every answer is real XDR built with the
// same SDK the page uses, so the decoding path runs exactly as it does against testnet.

const LEDGER = 6_340_000
const KEEL = deployments.keel.contractId
const LANE_A = deployments.keel.mandates.laneA
const LANE_B = deployments.keel.mandates.laneB
export const TREASURY = deployments.accounts.treasury
const USDC = deployments.tokens.usdc.sac
const EURC = deployments.tokens.eurc.sac
const TBRL = deployments.tokens.tbrl.sac
const FX = deployments.reflector.fx
const CEX = deployments.reflector.cex
export const FAIR_BRL = 17634804772920n
const RESERVE_TBRL = 113858157945n
const FAIR_EUR = 107057024855918n
export const REBALANCE_TX = '90ad151ea4ec4a13f6882ea44e67816a752be4c87270af142f4718ae33db5761'

const venue = (v: { kind: string; address: string }): [string, string] => [
  v.kind === 'aquarius' ? 'AquariusCp' : 'Soroswap',
  v.address,
]

function mandate(id: number): Record<string, unknown> {
  const laneA = id === LANE_A.id
  return {
    treasury: TREASURY,
    coin: laneA ? EURC : TBRL,
    quote: USDC,
    fx_feed: { oracle: FX, symbol: laneA ? 'EUR' : 'BRL' },
    quote_feed: { oracle: CEX, symbol: 'USDC' },
    cross_feed: laneA ? ['On', { oracle: CEX, symbol: 'EURC' }] : ['Off'],
    max_age_s: 900n,
    max_source_gap_bps: laneA ? 75 : 0,
    quote_depeg_bps: 100,
    band_bps: 50,
    weekend_band_bps: 100,
    max_trade_quote: laneA ? 5000000n : 500000000n,
    daily_cap_quote: laneA ? 20000000n : 5000000000n,
    keeper_share_bps: laneA ? 1000 : 2000,
    keeper_cap_quote: laneA ? 100000n : 10000000n,
    venues: (laneA ? LANE_A : LANE_B).venues.map(venue),
  }
}

function status(id: number): unknown[] {
  if (id === LANE_A.id) {
    return LANE_A.venues.map((v) => ({
      venue: venue(v),
      fair: FAIR_EUR,
      spot: FAIR_EUR,
      deviation_bps: -11n,
      band_bps: 50,
      reserve_coin: 20010929n,
      reserve_quote: 21399490n,
    }))
  }
  return LANE_B.venues.map((v, i) => ({
    venue: venue(v),
    fair: FAIR_BRL,
    spot: FAIR_BRL,
    deviation_bps: i === 0 ? -180n : 0n,
    band_bps: 50,
    reserve_coin: RESERVE_TBRL,
    reserve_quote: (RESERVE_TBRL * FAIR_BRL * (i === 0 ? 9_820n : 10_000n)) / 10n ** 18n,
  }))
}

export interface TestnetScenario {
  /** Contract error code `status` fails with, as when Reflector is stale. */
  statusError?: number
}

function answer(contract: string, method: string, args: xdr.ScVal[], scenario: TestnetScenario) {
  const id = Number(args[0] ? scValToNative(args[0]) : 0)
  if (contract === KEEL && method === 'status') {
    return scenario.statusError === undefined
      ? { value: status(id) }
      : { error: `HostError: Error(Contract, #${scenario.statusError})` }
  }
  if (contract === KEEL && method === 'mandate') return { value: mandate(id) }
  if (contract === KEEL && method === 'state') {
    return {
      value: {
        paused: false,
        day: BigInt(Math.floor(Date.now() / 86400000)),
        spent_quote: 236244991n,
      },
    }
  }
  if (method === 'balance') return { value: contract === USDC ? 9397000000n : 10000000000n }
  if (method === 'allowance') return { value: 10n ** 12n }
  if (method === 'get_fee_fraction') return { value: 30 }
  return { error: `HostError: no mock for ${method}` }
}

function simulate(envelope: string, scenario: TestnetScenario): unknown {
  const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET)
  const op = tx.operations[0] as Operation.InvokeHostFunction
  if (op.func.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a contract call')
  const call = op.func.invokeContract
  const contract = scValToNative(xdr.ScVal.scvAddress(call.contractAddress)) as string
  const result = answer(contract, call.functionName.toString(), call.args, scenario)
  if ('error' in result) return { latestLedger: LEDGER, error: result.error }
  return {
    latestLedger: LEDGER,
    minResourceFee: '100',
    results: [{ auth: [], xdr: nativeToScVal(result.value).toXDR('base64') }],
    transactionData: new SorobanDataBuilder().build().toXDR('base64'),
  }
}

const sym = (name: string): string => nativeToScVal(name, { type: 'symbol' }).toXDR('base64')

function event(contractId: string, ledger: number, at: Date, topic: string[], value: unknown) {
  return {
    type: 'contract',
    ledger,
    ledgerClosedAt: at.toISOString().replace('.000Z', 'Z'),
    contractId,
    id: `${ledger}-0`,
    operationIndex: 0,
    transactionIndex: 0,
    txHash: ledger === LEDGER - 5 ? REBALANCE_TX : `${ledger}`.padStart(64, 'a'),
    topic,
    value: nativeToScVal(value).toXDR('base64'),
  }
}

function laneBEvents(now: number): unknown[] {
  const aquarius = LANE_B.venues[0]?.address ?? ''
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000)
  return [
    event(aquarius, LEDGER - 400, at(40), [sym('update_reserves')], [20000000000n, 113409703575n]),
    event(aquarius, LEDGER - 10, at(2), [sym('update_reserves')], [19802915716n, 114540087523n]),
    event(
      KEEL,
      LEDGER - 5,
      at(1),
      [sym('rebalanced'), nativeToScVal(LANE_B.id, { type: 'u32' }).toXDR('base64')],
      {
        venue: 0,
        side: 0,
        amount_in: 132291000n,
        amount_out: 757747392n,
        fair: FAIR_BRL,
        s0_bps: -195n,
        s1_bps: -63n,
        edge: 1336273n,
        bounty: 1515491n,
        keeper: deployments.accounts.keeperHosted,
      },
    ),
    event(aquarius, LEDGER - 5, at(1), [sym('update_reserves')], [19934998867n, 113782312780n]),
  ]
}

/** Answers every Soroban RPC call the testnet pages make. */
export async function serveTestnet(page: Page, scenario: TestnetScenario = {}): Promise<void> {
  const now = Date.now()
  await page.route(
    (url) => url.hostname === 'soroban-testnet.stellar.org',
    async (route) => {
      const body = route.request().postDataJSON() as {
        id: number
        method: string
        params?: { transaction?: string; cursor?: string; pagination?: { cursor?: string } }
      }
      const reply = (result: unknown) =>
        route.fulfill({
          json: { jsonrpc: '2.0', id: body.id, result },
          headers: { 'access-control-allow-origin': '*' },
        })
      switch (body.method) {
        case 'getHealth':
          return reply({
            status: 'healthy',
            latestLedger: LEDGER,
            oldestLedger: LEDGER - 120_960,
            ledgerRetentionWindow: 120_960,
          })
        case 'simulateTransaction':
          return reply(simulate(body.params?.transaction ?? '', scenario))
        case 'getEvents': {
          const followUp = body.params?.pagination?.cursor !== undefined
          return reply({
            events: followUp ? [] : laneBEvents(now),
            latestLedger: LEDGER,
            oldestLedger: LEDGER - 120_000,
            latestLedgerCloseTime: String(Math.floor(now / 1000)),
            oldestLedgerCloseTime: '0',
            cursor: `${(BigInt(LEDGER) << 32n) - 1n}-4294967295`,
          })
        }
        default:
          return route.fulfill({ status: 400, json: { error: body.method } })
      }
    },
  )
}
