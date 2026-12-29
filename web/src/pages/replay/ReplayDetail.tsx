import { type ReactNode, Suspense, lazy, useMemo } from 'react'
import { deskApi } from '@/api'
import { useReplayVenue } from '@/api/hooks'
import type { ReplayRow, ReplaySummary, VenueReplay } from '@/api/types'
import { PhoneReveal } from '@/components/Disclosure'
import { Hint } from '@/components/Hint'
import { HoursBars } from '@/components/HoursBars'
import { ChartLegend } from '@/components/charts/ChartLegend'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toPoints, toSeconds } from '@/lib/chart'
import { formatBandPercent, formatInteger, formatUsdFine } from '@/lib/format'
import { offByText } from '@/lib/peg'
import { cn } from '@/lib/utils'
import {
  coinOfLabel,
  marketDiscount,
  replayCaveats,
  replayHeadline,
  venueOfLabel,
} from '@/lib/replay'
import { ReplayCoin } from './ReplayCoin'

const PegChart = lazy(() =>
  import('@/components/charts/PegChart').then((module) => ({ default: module.PegChart })),
)

export const KEEL_ACTS_HINT = 'Keel acts once the gap is bigger than the band plus pool fee.'
const MARKET_HINT =
  'Average price of every classic Stellar trade in this coin over the same days, against the real rate.'

interface ReplayDetailProps {
  row: ReplayRow
  summary: ReplaySummary
}

export function ReplayDetail({ row, summary }: ReplayDetailProps) {
  const headline = replayHeadline(row)
  const caveats = replayCaveats(row, summary)
  const discount = marketDiscount(row)
  return (
    <section aria-labelledby="replay-venue" className="tile flex flex-col gap-6 p-5 md:p-6">
      <div className="flex items-center gap-3">
        <ReplayCoin row={row} className="size-10" />
        <div>
          <h2 id="replay-venue" className="text-2xl font-semibold">
            {coinOfLabel(row.label, row.coin)} on {venueOfLabel(row.label)}
          </h2>
          <p className="text-sm text-muted-foreground">
            {row.coin}/{row.quote} pool, {formatBandPercent(row.fee_bps)} fee
          </p>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-2 lg:gap-10">
        <div className="flex flex-col gap-3">
          <p className="text-base font-semibold text-muted-foreground">
            {headline.window}, <Hint hint={KEEL_ACTS_HINT}>replayed with Keel</Hint>
          </p>
          <HoursBars
            observedHours={row.observed_hours_outside_band}
            keptHours={row.kept_hours_outside_band}
          />
        </div>
        <dl className="grid grid-cols-2 gap-3">
          <Fact label="Keel trades" sub={`Others made ${formatInteger(row.exogenous_trades)}`}>
            {formatInteger(row.interventions)}
          </Fact>
          <Fact
            label="Issuer gain"
            sub={`Keepers earned ${formatUsdFine(row.bounty_usd)}`}
            tone="good"
          >
            {formatUsdFine(row.treasury_net_usd)}
          </Fact>
          <Fact label="Worst gap" sub={`With Keel: ${offByText(row.kept_worst_bps)}`} tone="bad">
            {offByText(row.observed_worst_bps)}
          </Fact>
          <Fact label={<Hint hint={MARKET_HINT}>Whole-market discount</Hint>} prose>
            {discount ?? '-'}
          </Fact>
        </dl>
      </div>
      <p className="text-base">
        {headline.action}{' '}
        <span className="text-muted-foreground">Gains assume the issuer redeems at par.</span>
      </p>
      {caveats.length > 0 && (
        <ul className="space-y-1 rounded-xl bg-well px-4 py-3 text-base">
          {caveats.map((caveat) => (
            <li key={caveat}>{caveat}</li>
          ))}
        </ul>
      )}
      <PhoneReveal label="Show the replay chart">
        <VenueChart venueId={row.venue} />
      </PhoneReveal>
    </section>
  )
}

interface FactProps {
  label: ReactNode
  sub?: string
  tone?: 'good' | 'bad'
  /** A sentence rather than a figure, set smaller. */
  prose?: boolean
  children: ReactNode
}

function Fact({ label, sub, tone, prose, children }: FactProps) {
  return (
    <div className="flex flex-col gap-0.5 rounded-xl bg-well p-4">
      <dt className="text-sm font-semibold text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          prose ? 'text-base font-semibold' : 'text-2xl font-semibold tabular-nums',
          tone === 'good' && 'text-good-11',
          tone === 'bad' && 'text-bad-11',
        )}
      >
        {children}
      </dd>
      {sub && <dd className="text-sm text-muted-foreground">{sub}</dd>}
    </div>
  )
}

function VenueChart({ venueId }: { venueId: string }) {
  const { state, retry } = useReplayVenue(deskApi, venueId)
  if (state.status === 'loading') return <Skeleton className="h-80 w-full" />
  if (state.status === 'error') {
    return (
      <div className="flex h-80 flex-col items-center justify-center gap-3 rounded-lg bg-well">
        <p className="text-base font-medium text-muted-foreground">Replay path unavailable</p>
        <Button variant="outline" size="sm" onClick={retry} className="max-md:h-11">
          Retry
        </Button>
      </div>
    )
  }
  return <ReplayChart replay={state.data} />
}

function ReplayChart({ replay }: { replay: VenueReplay }) {
  const { lines, band, markers } = useMemo(() => {
    const at = (t: string) => toSeconds(t)
    return {
      lines: [
        {
          id: 'observed',
          label: 'Pool as it was',
          tone: 'muted' as const,
          points: toPoints(replay.series.map((p) => ({ time: at(p.t), value: p.observed_bps }))),
        },
        {
          id: 'kept',
          label: 'With Keel',
          tone: 'primary' as const,
          points: toPoints(replay.series.map((p) => ({ time: at(p.t), value: p.kept_bps }))),
        },
      ],
      band: toPoints(replay.series.map((p) => ({ time: at(p.t), value: p.band_bps }))),
      markers: replay.interventions.map((i) => ({ time: at(i.t), lineId: 'kept' })),
    }
  }, [replay])
  const { band_bps: weekday, weekend_band_bps: weekend } = replay.mandate
  return (
    <div className="space-y-3">
      <ChartLegend
        items={[
          { label: 'Pool as it was', tone: 'muted' },
          { label: 'With Keel', tone: 'primary' },
          { label: 'Keel trade', tone: 'marker' },
          { label: 'Real rate', tone: 'zero' },
          {
            label: `Allowed range, +/-${formatBandPercent(weekday)} (${formatBandPercent(weekend)} on weekends)`,
            tone: 'band',
          },
        ]}
      />
      <Suspense fallback={<Skeleton className="h-80 w-full" />}>
        <PegChart lines={lines} band={band} markers={markers} sampling="extreme" className="h-80" />
      </Suspense>
    </div>
  )
}
