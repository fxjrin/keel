import type { DeskState } from '@/api/hooks'
import type { DeskRow } from '@/api/types'
import { CoinAvatar } from '@/components/CoinAvatar'
import { buttonVariants } from '@/components/ui/button'
import { ProtocolMark, protocolOf } from '@/components/ProtocolMark'
import { Skeleton } from '@/components/ui/skeleton'
import { BAND_BPS, highlights, isHeadlineCandidate, rowStatus, venueName } from '@/lib/desk'
import { formatInteger } from '@/lib/format'
import { coinName, isOnPeg, priceVerdict } from '@/lib/peg'
import { routeHref } from '@/lib/route'
import { cn } from '@/lib/utils'
import { PegMeter } from '@/components/PegMeter'

const MAX_OFF_PEG_ROWS = 4

/** The furthest off-peg pools plus the largest healthy one, so both colors show up. */
function sampleRows(rows: readonly DeskRow[]): DeskRow[] {
  const off = rows
    .filter((row) => isHeadlineCandidate(row) && rowStatus(row).kind === 'off-peg')
    .sort((a, b) => Math.abs(b.deviation_bps ?? 0) - Math.abs(a.deviation_bps ?? 0))
    .slice(0, MAX_OFF_PEG_ROWS)
  const { healthy } = highlights(rows)
  return healthy ? [...off, healthy] : off
}

function PoolRow({ row }: { row: DeskRow }) {
  const bps = row.deviation_bps ?? 0
  const onPeg = isOnPeg(bps, BAND_BPS)
  return (
    <li className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 py-4 md:grid-cols-[auto_14rem_minmax(0,1fr)_10rem] md:gap-x-6">
      <CoinAvatar code={row.coin} issuer={row.coin_issuer} className="size-9" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-base font-semibold">
          {coinName(row.coin, row.coin_domain)}
        </span>
        <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <ProtocolMark protocol={protocolOf(row.venue_kind)} className="size-4 rounded-sm" />
          {venueName(row.venue_kind)}
        </span>
      </span>
      <PegMeter
        deviationBps={bps}
        bandBps={BAND_BPS}
        size="sm"
        className="col-span-3 row-start-2 md:col-span-1 md:row-start-auto"
      />
      <span
        className={cn(
          'col-start-3 row-start-1 text-right text-base font-semibold md:col-start-auto md:row-start-auto',
          onPeg ? 'text-good-11' : 'text-bad-11',
        )}
      >
        {priceVerdict(bps, BAND_BPS)}
      </span>
    </li>
  )
}

/** A short live list of mainnet pools on price meters, linking to the full table. */
export function MainnetNow({ state }: { state: DeskState }) {
  if (state.status === 'loading') return <Skeleton className="h-72 w-full rounded-2xl" />
  if (state.status !== 'ready') return null
  const { rows } = state.snapshot
  const off = rows.filter((row) => rowStatus(row).kind === 'off-peg').length
  return (
    <div className="flex flex-col gap-4">
      <p className="text-xl text-balance md:text-2xl">
        <strong className="text-bad-11">{formatInteger(off)}</strong> of{' '}
        {formatInteger(rows.length)} pools pay more or less than the coin promises.
      </p>
      <ul aria-label="Mainnet pools" className="divide-y border-y">
        {sampleRows(rows).map((row) => (
          <PoolRow key={row.venue_id} row={row} />
        ))}
      </ul>
      <a
        href={routeHref('market')}
        className={buttonVariants({ variant: 'outline', size: 'lg', className: 'self-start' })}
      >
        See all {formatInteger(rows.length)} pools
      </a>
    </div>
  )
}
