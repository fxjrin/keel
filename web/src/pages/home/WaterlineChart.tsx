import { type PointerEvent, useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { unitValueNumber } from '@/lib/peg'
import {
  type Frame,
  type Waterline,
  gapPath,
  readingAt,
  stepPath,
  tradePath,
  xOf,
  yOf,
} from '@/lib/waterline'

const FRAME: Frame = { width: 1000, height: 400, top: 1.035, bottom: 0.845 }
const GUIDES = [0.95, 0.9, 0.85] as const

const dayFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})
const momentFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
})

const percent = (value: number, whole: number): string => `${(value / whole) * 100}%`
const priceText = (value: number): string => unitValueNumber((value - 1) * 10_000)

function Reading({ line, time, keel }: { line: Waterline; time: number | null; keel: boolean }) {
  const reading = readingAt(line, time ?? line.end)
  return (
    <p aria-live="off" className="min-h-11 text-base text-muted-foreground md:min-h-0">
      {time === null ? (
        'Move along the chart to read any moment.'
      ) : (
        <>
          {momentFormat.format(new Date(time * 1000))} UTC: 1 NGNC fetched{' '}
          <strong className="text-bad-11">{priceText(reading.observed)}</strong> naira
          {keel && (
            <>
              , with Keel <strong className="text-good-11">{priceText(reading.kept)}</strong>
            </>
          )}
          .
        </>
      )}
    </p>
  )
}

/** The pool price as depth below the real rate; with Keel on, the line stays at the surface. */
export function WaterlineChart({ line, keel }: { line: Waterline; keel: boolean }) {
  const [time, setTime] = useState<number | null>(null)
  const paths = useMemo(
    () => ({
      gap: gapPath(line, FRAME, 'observed'),
      observed: stepPath(line, FRAME, 'observed'),
      kept: stepPath(line, FRAME, 'kept'),
      trades: tradePath(line, FRAME),
    }),
    [line],
  )
  const surface = percent(yOf(FRAME, 1), FRAME.height)
  const follow = (event: PointerEvent<HTMLDivElement>): void => {
    const box = event.currentTarget.getBoundingClientRect()
    const share = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
    setTime(Math.round(line.start + share * (line.end - line.start)))
  }
  const cursor = time === null ? null : readingAt(line, time)
  return (
    <figure className="flex flex-col gap-3">
      <div
        role="img"
        aria-label={`One NGNC on Aquarius, ${dayFormat.format(new Date(line.start * 1000))} to ${dayFormat.format(new Date(line.end * 1000))}: as low as ${priceText(line.lowest.observed)} naira as it was, never below ${priceText(line.lowest.kept)} with Keel.`}
        onPointerMove={follow}
        onPointerDown={follow}
        onPointerLeave={() => setTime(null)}
        className="relative h-72 touch-pan-y md:h-[26rem]"
      >
        {GUIDES.map((value) => (
          <div
            key={value}
            aria-hidden="true"
            className="absolute inset-x-0 border-t border-gray-4"
            style={{ top: percent(yOf(FRAME, value), FRAME.height) }}
          >
            <span className="absolute right-0 bottom-0.5 text-sm text-muted-foreground">
              {value.toFixed(2)}
            </span>
          </div>
        ))}
        <svg
          viewBox={`0 0 ${FRAME.width} ${FRAME.height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          className="absolute inset-0 size-full overflow-visible"
        >
          <path
            d={paths.gap}
            className={cn('fill-bad-4 transition-opacity duration-700', keel && 'opacity-45')}
          />
          <path
            d={paths.observed}
            fill="none"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            className={cn('stroke-bad-9 transition-opacity duration-700', keel && 'opacity-40')}
          />
          <g
            className={cn(
              'transition-[clip-path] duration-[1400ms] ease-out motion-reduce:transition-none',
              keel ? '[clip-path:inset(-20%_0_-20%_0)]' : '[clip-path:inset(-20%_100%_-20%_0)]',
            )}
          >
            <path
              d={paths.kept}
              fill="none"
              strokeWidth={3}
              vectorEffect="non-scaling-stroke"
              className="stroke-good-9"
            />
            <path
              d={paths.trades}
              fill="none"
              strokeWidth={8}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              className="stroke-good-9"
            />
          </g>
        </svg>
        <div
          aria-hidden="true"
          className="absolute inset-x-0 border-t-2 border-foreground"
          style={{ top: surface }}
        >
          <span className="absolute bottom-7 left-0 text-base font-semibold">1 naira</span>
        </div>
        {cursor && time !== null && (
          <div
            aria-hidden="true"
            className="absolute inset-y-0 w-px bg-foreground"
            style={{ left: percent(xOf(line, FRAME, time), FRAME.width) }}
          />
        )}
      </div>
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <Reading line={line} time={time} keel={keel} />
        <span className="text-sm text-muted-foreground">
          NGNC/USDC on Aquarius, Stellar mainnet, {dayFormat.format(new Date(line.start * 1000))} to{' '}
          {dayFormat.format(new Date(line.end * 1000))}
        </span>
      </figcaption>
    </figure>
  )
}
