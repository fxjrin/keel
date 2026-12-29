import type { DeskRow } from '@/api/types'
import type { RowStatus } from '@/lib/desk'
import { formatAge, formatBps, formatPercent, formatPrice } from '@/lib/format'
import { cn } from '@/lib/utils'

// Reflector prices and the desk's fixed-point fields carry 14 decimals.
const PRICE_DECIMALS = 14
// Past this spread the SDEX midpoint says nothing about where the coin trades.
const WIDE_SPREAD_BPS = 1_000

export const priceText = (e14: string | null): string | null =>
  e14 === null ? null : formatPrice(e14, PRICE_DECIMALS)

export const bpsText = (bps: number): string => `${formatBps(bps)} bps`

export function Missing({ className }: { className?: string }) {
  return <span className={cn('text-muted-foreground', className)}>-</span>
}

const STATE_WORD: Readonly<Record<RowStatus['kind'], string>> = {
  'on-peg': 'Fair price',
  'off-peg': 'Off its rate',
  'oracle-stale': 'Rate is old',
  'source-gap': 'Rates disagree',
  'no-fair': 'No real rate',
  'no-spot': 'No pool data',
}

/** Off peg is red whichever way the coin drifted; on peg is green. */
export function stateTone(kind: RowStatus['kind']): string {
  switch (kind) {
    case 'off-peg':
      return 'text-negative'
    case 'oracle-stale':
    case 'source-gap':
      return 'text-warning'
    case 'no-fair':
    case 'no-spot':
      return 'text-muted-foreground'
    case 'on-peg':
      return 'text-positive'
  }
}

export function StateWord({ status }: { status: RowStatus }) {
  return (
    <span className={cn('font-medium', stateTone(status.kind))}>{STATE_WORD[status.kind]}</span>
  )
}

function statusDetail(status: RowStatus): string | null {
  switch (status.kind) {
    case 'oracle-stale':
      return `, ${formatAge(status.ageS)} old`
    case 'source-gap':
      return ` by ${formatPercent(status.gapBps)}`
    default:
      return null
  }
}

/** Status as plain text; only the state word carries color. */
export function StatusText({ status }: { status: RowStatus }) {
  const detail = statusDetail(status)
  return (
    <span>
      <StateWord status={status} />
      {detail && <span className="text-muted-foreground">{detail}</span>}
    </span>
  )
}

export type SdexView =
  { kind: 'deviation'; bps: number } | { kind: 'wide' } | { kind: 'one-sided' } | { kind: 'none' }

export function sdexView(sdex: DeskRow['sdex']): SdexView {
  if (sdex === null) return { kind: 'none' }
  if (sdex.deviation_bps !== null) return { kind: 'deviation', bps: sdex.deviation_bps }
  if (sdex.bid === null || sdex.ask === null) return { kind: 'one-sided' }
  if (sdex.spread_bps !== null && sdex.spread_bps > WIDE_SPREAD_BPS) return { kind: 'wide' }
  return { kind: 'none' }
}

export const feeText = (feeBps: number): string => `${(feeBps / 100).toFixed(2)}%`

export const pairText = (row: DeskRow): string => `${row.coin}/${row.quote}`
