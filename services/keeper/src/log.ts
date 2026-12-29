import { KEEL_ERRORS, TOKEN_DECIMALS, formatUnits } from '@keel/core'
import type { Decision } from './decide.js'
import type { ReceiptView, VenueStatus } from './keel.js'

/** Token codes for the mandate's coin and quote. */
export interface Labels {
  coin: string
  quote: string
}

export interface LineContext {
  at: Date
  ledger: number
  mandateId: number
  labels: Labels
}

export type TradeDecision = Extract<Decision, { kind: 'trade' }>

/** How a planned rebalance ended. */
export type Outcome =
  | { kind: 'landed'; hash: string; receipt: ReceiptView }
  | { kind: 'refused'; error: string }
  | { kind: 'failed'; hash: string; error: string }

// errors of the contracts keel calls, as they surface through a rebalance
const NESTED_ERRORS: Readonly<Record<number, string>> = {
  9: 'AllowanceTooLow',
  10: 'BalanceTooLow',
  13: 'TrustlineMissing',
  2006: 'AquariusOutMinNotSatisfied',
}

export function errorName(code: number | undefined, fallback: string): string {
  if (code === undefined) return fallback
  return KEEL_ERRORS[code] ?? NESTED_ERRORS[code] ?? `Error(Contract, #${code})`
}

const amount = (value: bigint, code: string): string =>
  `${formatUnits(value, TOKEN_DECIMALS)} ${code}`

function prefix(ctx: LineContext, venueIdx: number, status: VenueStatus): string {
  const venue = `${venueIdx}:${status.venue.kind}:${status.venue.address.slice(0, 5)}`
  return [
    ctx.at.toISOString(),
    `ledger=${ctx.ledger}`,
    `mandate=${ctx.mandateId}`,
    `venue=${venue}`,
    `dev=${status.deviationBps}bps`,
    `band=${status.bandBps}bps`,
  ].join(' ')
}

/** One log line for a decision that sends nothing. */
export function decisionLine(ctx: LineContext, decision: Exclude<Decision, TradeDecision>): string {
  const head = prefix(ctx, decision.venueIdx, decision.status)
  switch (decision.kind) {
    case 'inside':
      return `${head} inside band`
    case 'wait':
      return `${head} ${decision.side} outside band, acting from ledger ${decision.readyAt}`
    case 'skip':
      return `${head} ${decision.side} skipped: ${decision.reason} leaves no size`
  }
}

/** One log line for a rebalance: size, edge and bounty, then the tx hash or the refusal. */
export function tradeLine(ctx: LineContext, decision: TradeDecision, outcome: Outcome): string {
  const { plan } = decision
  const { coin, quote } = ctx.labels
  const [paid, received] = plan.side === 'buy' ? [quote, coin] : [coin, quote]
  const numbers = outcome.kind === 'landed' ? { ...plan, ...outcome.receipt } : plan
  const body = [
    plan.side,
    `size=${amount(numbers.amountIn, paid)}`,
    `out=${amount(numbers.amountOut, received)}`,
    `edge=${amount(numbers.edge, quote)}`,
    `bounty=${amount(numbers.bounty, received)}`,
    `s1=${numbers.s1Bps}bps`,
    `limit=${plan.limit}`,
  ].join(' ')
  const head = prefix(ctx, decision.venueIdx, decision.status)
  switch (outcome.kind) {
    case 'landed':
      return `${head} ${body} tx=${outcome.hash}`
    case 'refused':
      return `${head} ${body} refused in simulation: ${outcome.error}`
    case 'failed':
      return `${head} ${body} tx=${outcome.hash} failed: ${outcome.error}`
  }
}
