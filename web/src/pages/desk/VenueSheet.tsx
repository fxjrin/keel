import { type ReactNode, Suspense, lazy, useMemo } from 'react'
import { deskApi } from '@/api'
import { useReplaySummary, useSeries } from '@/api/hooks'
import type { DeskRow, SeriesPoint } from '@/api/types'
import { CoinAvatar } from '@/components/CoinAvatar'
import { ChartLegend } from '@/components/charts/ChartLegend'
import { ContractLink, LedgerLink } from '@/components/ExplorerLink'
import { HoursBars } from '@/components/HoursBars'
import { PegMeter, PriceCompare } from '@/components/PegMeter'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { toLinePoints } from '@/lib/chart'
import { BAND_BPS, isConstantProduct, rowStatus, venueName } from '@/lib/desk'
import { formatAge, formatBandPercent, formatInteger, formatUsd } from '@/lib/format'
import { currencyOfCoin, currencyPhrase, isOnPeg, offByText, priceVerdict } from '@/lib/peg'
import { replayHeadline } from '@/lib/replay'
import { routeHref } from '@/lib/route'
import { LINK_CLASS, cn } from '@/lib/utils'
import { StatusText, bpsText, feeText, pairText, priceText, sdexView } from './cells'

// The chart library is only needed once a pool is opened, so it loads with the panel.
const PegChart = lazy(() =>
  import('@/components/charts/PegChart').then((module) => ({ default: module.PegChart })),
)

interface VenueSheetProps {
  row: DeskRow | null
  now: number
  onClose: () => void
}

export function VenueSheet({ row, now, onClose }: VenueSheetProps) {
  return (
    <Sheet open={row !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent>{row && <VenueDetail row={row} now={now} />}</SheetContent>
    </Sheet>
  )
}

function VenueDetail({ row, now }: { row: DeskRow; now: number }) {
  const venue = venueName(row.venue_kind)
  const kind = isConstantProduct(row.venue_kind) ? 'pool' : 'pool, quotes only'
  return (
    <>
      <SheetHeader>
        <div className="flex items-center gap-3">
          <CoinAvatar code={row.coin} issuer={row.coin_issuer} />
          <div className="min-w-0">
            <SheetTitle>
              {row.coin} on {venue}
            </SheetTitle>
            <SheetDescription>
              {pairText(row)} {kind}, {feeText(row.fee_bps)} fee
            </SheetDescription>
          </div>
        </div>
      </SheetHeader>
      <div className="flex-1 space-y-6 overflow-y-auto px-5 pb-8">
        <Headline row={row} />
        <ChartSection row={row} />
        <ReplaySummary venueId={row.venue_id} />
        <Details row={row} now={now} />
        {row.notes.length > 0 && <Notes notes={row.notes} />}
      </div>
    </>
  )
}

function Headline({ row }: { row: DeskRow }) {
  const currency = currencyOfCoin(row.coin)
  if (row.deviation_bps === null) {
    return (
      <section>
        <p className="text-3xl font-semibold text-muted-foreground">No real rate</p>
        <p className="mt-1 text-base">
          <StatusText status={rowStatus(row)} />
        </p>
      </section>
    )
  }
  const bps = row.deviation_bps
  const onPeg = isOnPeg(bps, BAND_BPS)
  return (
    <section className="flex flex-col gap-5">
      <div>
        <p className={cn('text-3xl font-semibold', onPeg ? 'text-good-11' : 'text-bad-11')}>
          {priceVerdict(bps, BAND_BPS)}
        </p>
        <p className="mt-1 flex flex-wrap gap-x-3 text-base">
          <StatusText status={rowStatus(row)} />
          <span className="text-muted-foreground">
            {offByText(bps)} {currencyPhrase(currency)}, {bpsText(bps)}
          </span>
        </p>
      </div>
      {currency && <PriceCompare deviationBps={bps} bandBps={BAND_BPS} currency={currency} />}
      <PegMeter deviationBps={bps} bandBps={BAND_BPS} bubble={priceVerdict(bps, BAND_BPS)} />
    </section>
  )
}

function ChartSection({ row }: { row: DeskRow }) {
  const { state, retry } = useSeries(deskApi, row.venue_id)
  const bandLabel = `Fair range, +/-${formatBandPercent(BAND_BPS)}`
  return (
    <section className="space-y-3 tile p-4">
      <h3 className="text-lg font-semibold">Pool price vs real rate, last 7 days</h3>
      {state.status === 'loading' ? (
        <Skeleton className="h-60 w-full" />
      ) : state.status === 'error' ? (
        <ChartMessage
          title={
            state.error.kind === 'not-found' ? 'No history for this pool' : 'History unavailable'
          }
          action={
            state.error.kind === 'not-found' ? null : (
              <Button variant="outline" size="sm" onClick={retry} className="max-md:h-11">
                Retry
              </Button>
            )
          }
        />
      ) : state.data.line.length === 0 ? (
        <ChartMessage title="No price history yet" action={null} />
      ) : (
        <Suspense fallback={<Skeleton className="h-60 w-full" />}>
          <ChartLegend
            items={[
              { label: 'Pool price', tone: 'primary' },
              { label: 'Real rate', tone: 'zero' },
              { label: bandLabel, tone: 'band' },
            ]}
          />
          <PoolChart line={state.data.line} />
        </Suspense>
      )}
    </section>
  )
}

function PoolChart({ line }: { line: readonly SeriesPoint[] }) {
  const lines = useMemo(
    () => [
      { id: 'pool', label: 'Pool price', tone: 'primary' as const, points: toLinePoints(line) },
    ],
    [line],
  )
  return <PegChart lines={lines} band={BAND_BPS} sampling="hold" />
}

function ChartMessage({ title, action }: { title: string; action: ReactNode }) {
  return (
    <div className="flex h-60 flex-col items-center justify-center gap-3 rounded-lg bg-well">
      <p className="text-base font-medium text-muted-foreground">{title}</p>
      {action}
    </div>
  )
}

function ReplaySummary({ venueId }: { venueId: string }) {
  const { state } = useReplaySummary(deskApi)
  const row = state.status === 'ready' ? state.data.venues.find((v) => v.venue === venueId) : null
  if (state.status === 'loading') return <Skeleton className="h-24 w-full" />
  if (!row) return null
  const headline = replayHeadline(row)
  return (
    <section className="flex flex-col gap-4 tile p-4">
      <div>
        <h3 className="text-lg font-semibold">With a Keel mandate</h3>
        <p className="text-sm text-muted-foreground">{headline.window}, replayed</p>
      </div>
      <HoursBars
        observedHours={row.observed_hours_outside_band}
        keptHours={row.kept_hours_outside_band}
      />
      <p className="text-base text-muted-foreground">{headline.action}</p>
      <a
        href={routeHref('replay', venueId)}
        className={cn(
          LINK_CLASS,
          'inline-flex h-11 w-fit items-center text-base font-semibold md:h-auto',
        )}
      >
        Open the replay
      </a>
    </section>
  )
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-4 border-b py-2 last:border-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  )
}

function sdexText(row: DeskRow): string {
  const sdex = sdexView(row.sdex)
  switch (sdex.kind) {
    case 'deviation':
      return `${offByText(sdex.bps)} the real rate`
    case 'wide':
      return 'Too few orders to tell'
    case 'one-sided':
      return 'Orders on one side only'
    case 'none':
      return '-'
  }
}

function fixText(row: DeskRow): string {
  if (row.dollars_to_fair === null || row.side_to_fair === null) return '-'
  if (row.side_to_fair === 'none') return 'Already at the real rate'
  const verb = row.side_to_fair === 'buy' ? 'Buy' : 'Sell'
  return `${verb} ${row.coin} for ${formatUsd(row.dollars_to_fair)}`
}

function Details({ row, now }: { row: DeskRow; now: number }) {
  const fair = priceText(row.fair_e14)
  const spot = priceText(row.spot_e14)
  const lastTradeAge =
    row.last_trade_at === null ? null : (now - Date.parse(row.last_trade_at)) / 1000
  return (
    <section>
      <h3 className="text-lg font-semibold">Pool</h3>
      <dl className="mt-2">
        <DetailRow label="Real rate (Reflector)">{fair ? `${fair} ${row.quote}` : '-'}</DetailRow>
        <DetailRow label={isConstantProduct(row.venue_kind) ? 'Pool price' : 'Pool quote'}>
          {spot ? `${spot} ${row.quote}` : '-'}
        </DetailRow>
        <DetailRow label="Cost to fix">{fixText(row)}</DetailRow>
        <DetailRow label="Pool size">
          {row.tvl_usd === null ? '-' : formatUsd(row.tvl_usd)}
        </DetailRow>
        <DetailRow label="Trades in 7 days">{formatInteger(row.trades_7d)}</DetailRow>
        <DetailRow label="Last trade">
          {lastTradeAge === null ? 'None in 7 days' : `${formatAge(lastTradeAge)} ago`}
        </DetailRow>
        <DetailRow label="Stellar order book (SDEX)">{sdexText(row)}</DetailRow>
        {row.source_gap_bps !== null && (
          <DetailRow label="Gap between Reflector sources">
            {offByText(row.source_gap_bps)}
          </DetailRow>
        )}
        <DetailRow label="Real rate age">
          {row.oracle_age_s === null ? '-' : formatAge(row.oracle_age_s)}
        </DetailRow>
        <DetailRow label="FX markets">{row.weekend ? 'Closed for the weekend' : 'Open'}</DetailRow>
        <DetailRow label="Ledger">
          <LedgerLink ledger={row.last_ledger}>{formatInteger(row.last_ledger)}</LedgerLink>
        </DetailRow>
        <DetailRow label="Pool contract">
          <ContractLink id={row.pool} />
        </DetailRow>
      </dl>
    </section>
  )
}

const sentenceCase = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

function Notes({ notes }: { notes: readonly string[] }) {
  return (
    <section>
      <h3 className="text-lg font-semibold">Notes</h3>
      <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
        {notes.map((note) => (
          <li key={note}>{sentenceCase(note)}</li>
        ))}
      </ul>
    </section>
  )
}
