import { deskApi } from '@/api'
import { useReplaySummary } from '@/api/hooks'
import type { ReplayRow, ReplaySummary } from '@/api/types'
import { ApiDown } from '@/components/ApiDown'
import { Hint } from '@/components/Hint'
import { PageHeader } from '@/components/PageHeader'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatInteger, formatUsdFine } from '@/lib/format'
import {
  coinOfLabel,
  defaultVenue,
  excludedReason,
  rankVenues,
  trustNote,
  venueOfId,
  venueOfLabel,
} from '@/lib/replay'
import { routeHref } from '@/lib/route'
import { cn } from '@/lib/utils'
import { ReplayCoin } from './ReplayCoin'
import { KEEL_ACTS_HINT, ReplayDetail } from './ReplayDetail'

const dayFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})
const yearFormat = new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: 'UTC' })

function windowText(summary: ReplaySummary): string {
  const start = new Date(summary.window.start)
  const end = new Date(summary.window.end)
  return `Recorded on Stellar mainnet, ${dayFormat.format(start)} to ${dayFormat.format(end)}, ${yearFormat.format(end)} (UTC)`
}

export function ReplayPage({ venueParam }: { venueParam: string | null }) {
  const { state, retry } = useReplaySummary(deskApi)
  const summary = state.status === 'ready' ? state.data : null
  return (
    <>
      <PageHeader
        title="Replay"
        subtitle="What a Keel mandate would have done on real Stellar pools, replayed trade by trade."
        meta={
          <div className="flex flex-col gap-3">
            {summary && <p className="text-sm text-muted-foreground">{windowText(summary)}</p>}
          </div>
        }
      />
      {state.status === 'loading' ? (
        <Skeleton className="h-[32rem] w-full rounded-xl" />
      ) : state.status === 'error' ? (
        <ApiDown error={state.error} onRetry={retry} notFoundTitle="No replay has run yet" />
      ) : (
        <ReplayBody summary={state.data} venueParam={venueParam} />
      )}
    </>
  )
}

function ReplayBody({
  summary,
  venueParam,
}: {
  summary: ReplaySummary
  venueParam: string | null
}) {
  const selectedId =
    venueParam && summary.venues.some((v) => v.venue === venueParam)
      ? venueParam
      : defaultVenue(summary)
  const selected = summary.venues.find((v) => v.venue === selectedId) ?? null
  if (!selected) {
    return (
      <div className="tile px-6 py-16 text-center">
        <p className="text-base font-medium">No pools in this replay</p>
      </div>
    )
  }
  return (
    <div className="space-y-6">
      <ReplayDetail key={selected.venue} row={selected} summary={summary} />
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Every replayed pool</h2>
        <ReplayTable rows={summary.venues} selectedId={selected.venue} />
        {summary.excluded.length > 0 && <Excluded summary={summary} />}
      </section>
    </div>
  )
}

const hoursCell = (hours: number): string =>
  hours < 10 ? hours.toFixed(1) : formatInteger(Math.round(hours))

const EDGE = 'first:pl-4 last:pr-4 md:first:pl-5 md:last:pr-5'

function ReplayTable({ rows, selectedId }: { rows: readonly ReplayRow[]; selectedId: string }) {
  const sorted = rankVenues(rows)
  return (
    <div className="overflow-hidden tile">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={EDGE}>Pool</TableHead>
            <TableHead className={cn(EDGE, 'text-right')}>Hours off</TableHead>
            <TableHead className={cn(EDGE, 'text-right')}>
              <Hint hint={KEEL_ACTS_HINT}>With Keel</Hint>
            </TableHead>
            <TableHead className={cn(EDGE, 'hidden text-right md:table-cell')}>
              Keel trades
            </TableHead>
            <TableHead className={cn(EDGE, 'hidden text-right md:table-cell')}>
              Issuer gain at the real rate
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((row) => {
            const selected = row.venue === selectedId
            return (
              <TableRow
                key={row.venue}
                data-selected={selected || undefined}
                className="relative hover:bg-well has-[a:focus-visible]:bg-gray-2 data-[selected]:bg-gray-3"
              >
                <TableCell className={cn(EDGE, 'max-md:w-full max-md:max-w-0')}>
                  <div className="flex items-center gap-2 md:gap-3">
                    <ReplayCoin row={row} className="max-md:size-6" />
                    <div className="min-w-0 whitespace-normal">
                      <a
                        href={routeHref('replay', row.venue)}
                        aria-current={selected ? 'true' : undefined}
                        className="font-medium after:absolute after:inset-0 focus-visible:outline-none"
                      >
                        {coinOfLabel(row.label, row.coin)} on {venueOfLabel(row.label)}
                      </a>
                      <div className="text-sm text-muted-foreground">
                        {row.coin}/{row.quote}
                        <span className="max-md:sr-only"> pool</span>
                        {trustNote(row) && <>, {trustNote(row)}</>}
                      </div>
                    </div>
                  </div>
                </TableCell>
                <TableCell className={cn(EDGE, 'text-right')}>
                  {hoursCell(row.observed_hours_outside_band)}
                </TableCell>
                <TableCell className={cn(EDGE, 'text-right font-medium')}>
                  {hoursCell(row.kept_hours_outside_band)}
                </TableCell>
                <TableCell className={cn(EDGE, 'hidden text-right md:table-cell')}>
                  {formatInteger(row.interventions)}
                </TableCell>
                <TableCell className={cn(EDGE, 'hidden text-right md:table-cell')}>
                  {formatUsdFine(row.treasury_net_usd)}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

function Excluded({ summary }: { summary: ReplaySummary }) {
  return (
    <p className="text-sm text-muted-foreground">
      Not replayed:{' '}
      {summary.excluded
        .map((item) => `${venueOfId(item.venue)} (${excludedReason(item.reason)})`)
        .join(', ')}
      .
    </p>
  )
}
