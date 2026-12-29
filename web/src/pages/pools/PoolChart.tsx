import { Suspense, lazy, useMemo } from 'react'
import { ChartLegend } from '@/components/charts/ChartLegend'
import { Skeleton } from '@/components/ui/skeleton'
import { formatBandPercent } from '@/lib/format'
import { pointsSince, recentWindow } from '@/lib/recent'
import type { LaneData } from '@/testnet/hooks'
import { bandAt, isWeekend, laneHistory, venueLabel } from '@/testnet/lane'
import type { Pool } from '@/testnet/pools'

const PegChart = lazy(() =>
  import('@/components/charts/PegChart').then((module) => ({ default: module.PegChart })),
)

const GRID = { maxPoints: 1500, minStep: 5 }

/** The pool's distance from the real rate around its latest keeper trades. */
export function PoolChart({ pool: { lane, venue }, data }: { pool: Pool; data: LaneData }) {
  const nowSeconds = Math.floor(data.readAt / 1000)
  const { points, band, markers, span } = useMemo(() => {
    const history = laneHistory({
      venues: [venue],
      coin: lane.coin.sac,
      events: data.events,
      statuses: data.statuses ?? [],
      now: nowSeconds,
    })
    const times = data.events.flatMap((e) =>
      e.kind === 'rebalance' && e.venueIdx === venue.idx ? [e.time] : [],
    )
    const window = recentWindow(times, nowSeconds)
    const start = nowSeconds - window.seconds
    const line = pointsSince(history.get(venue.address) ?? [], start)
    const seen = [...new Set(line.map((p) => p.time))].sort((a, b) => a - b)
    return {
      points: line,
      band: seen.map((time) => ({ time, value: bandAt(data.mandate, time) })),
      markers: times
        .filter((time) => time >= start)
        .map((time) => ({ time, lineId: venue.address })),
      span: window.label,
    }
  }, [lane, venue, data, nowSeconds])
  const range = formatBandPercent(bandAt(data.mandate, nowSeconds))
  const label = `${venueLabel(venue.kind)} pool`
  return (
    <section
      aria-label="Price history"
      className="flex flex-col gap-4 rounded-2xl border bg-card p-4 md:p-6"
    >
      <h2 className="text-lg font-semibold">Pool price against the real rate, {span}</h2>
      {points.length === 0 ? (
        <div className="grid h-80 place-items-center rounded-xl bg-well">
          <p className="font-medium text-muted-foreground">No pool history yet</p>
        </div>
      ) : (
        <Suspense fallback={<Skeleton className="h-80 w-full" />}>
          <PegChart
            lines={[{ id: venue.address, label, tone: 'primary', points }]}
            band={band}
            markers={markers}
            sampling="extreme"
            grid={GRID}
            className="h-80"
          />
        </Suspense>
      )}
      <ChartLegend
        items={[
          { label, tone: 'primary' },
          { label: 'Keel trade', tone: 'marker' },
          { label: 'Real rate', tone: 'zero' },
          {
            label: `Allowed range, +/-${range}${isWeekend(nowSeconds) ? ' this weekend' : ''}`,
            tone: 'band',
          },
        ]}
      />
    </section>
  )
}
