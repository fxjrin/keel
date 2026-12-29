import { useEffect, useMemo, useState } from 'react'
import type { VenueReplay } from '@/api/types'
import { buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatHours, formatInteger, formatUsd } from '@/lib/format'
import { usePrefersReducedMotion } from '@/lib/media'
import { unitValueNumber } from '@/lib/peg'
import { routeHref } from '@/lib/route'
import { LINK_CLASS, SEGMENT_GROUP_CLASS, segmentClass } from '@/lib/utils'
import { toWaterline } from '@/lib/waterline'
import { WaterlineChart } from './WaterlineChart'
import { useRecordedReplay } from './useRecordedReplay'

const TURN_ON_AFTER_MS = 2_200

const STATES = [
  { keel: false, label: 'As it was' },
  { keel: true, label: 'With Keel' },
] as const

function KeelSwitch({ keel, onChange }: { keel: boolean; onChange: (keel: boolean) => void }) {
  return (
    <div role="group" aria-label="Replay" className={SEGMENT_GROUP_CLASS}>
      {STATES.map((state) => (
        <button
          key={state.label}
          type="button"
          aria-pressed={keel === state.keel}
          onClick={() => onChange(state.keel)}
          className={segmentClass(keel === state.keel)}
        >
          {state.label}
        </button>
      ))}
    </div>
  )
}

/** Shows the pool as it was first, then turns Keel on once unless the reader already chose. */
function useKeelSwitch(ready: boolean) {
  const still = usePrefersReducedMotion()
  const [chosen, setChosen] = useState<boolean | null>(null)
  const [turned, setTurned] = useState(false)
  useEffect(() => {
    if (!ready || still) return
    const timer = setTimeout(() => setTurned(true), TURN_ON_AFTER_MS)
    return () => clearTimeout(timer)
  }, [ready, still])
  return { keel: chosen ?? (turned || still), choose: setChosen }
}

function Verdict({ replay, keel }: { replay: VenueReplay; keel: boolean }) {
  const hours = keel ? replay.kept.hours_outside_band : replay.observed.hours_outside_band
  return (
    <p className="text-xl md:text-2xl">
      Off its real rate for{' '}
      <strong className={keel ? 'text-good-11' : 'text-bad-11'}>{formatHours(hours)}</strong> of{' '}
      {formatInteger(Math.round(replay.window.hours))}
    </p>
  )
}

export function Story() {
  const replay = useRecordedReplay()
  const line = useMemo(() => (replay ? toWaterline(replay) : null), [replay])
  const { keel, choose } = useKeelSwitch(line !== null)
  const low = line ? unitValueNumber((line.lowest.observed - 1) * 10_000).slice(0, 4) : '0.85'
  return (
    <section aria-labelledby="story" className="flex flex-col gap-8 md:gap-12">
      <div className="grid items-end gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] lg:gap-16">
        <h1
          id="story"
          className="text-[2.5rem] leading-[1.04] font-semibold tracking-tight text-balance md:text-6xl md:leading-none"
        >
          1&nbsp;NGNC should fetch 1&nbsp;naira. This pool paid as little as {low}.
        </h1>
        <div className="flex flex-col items-start gap-6">
          <p className="text-lg text-muted-foreground md:text-xl">
            Only the issuer can redeem a local stablecoin at full value, so when a pool drifts few
            others close the gap. Keel lets the issuer's own treasury close it, one capped trade at
            a time, called by anyone.
          </p>
          <div className="flex flex-wrap gap-3">
            <a href={routeHref('pools')} className={buttonVariants({ size: 'lg' })}>
              Open the pools
            </a>
            <a
              href={routeHref('issuer')}
              className={buttonVariants({ size: 'lg', variant: 'outline' })}
            >
              Protect a coin
            </a>
          </div>
        </div>
      </div>
      {replay && line ? (
        <>
          <div className="flex flex-col gap-4 rounded-2xl border bg-card p-4 md:p-8">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <Verdict replay={replay} keel={keel} />
              <KeelSwitch keel={keel} onChange={choose} />
            </div>
            <WaterlineChart line={line} keel={keel} />
          </div>
          <p className="max-w-4xl text-xl md:text-2xl">
            Same pool, same trades by everyone else. Holding the price for{' '}
            {Math.round(replay.window.hours / 24)} days would have taken{' '}
            <strong>{replay.keel.interventions} trades</strong> worth{' '}
            <strong>{formatUsd(replay.keel.notional_usd)}</strong> together.{' '}
            <a href={routeHref('replay')} className={LINK_CLASS}>
              See how the replay works
            </a>
          </p>
        </>
      ) : (
        <Skeleton className="h-96 w-full rounded-xl" />
      )}
    </section>
  )
}
