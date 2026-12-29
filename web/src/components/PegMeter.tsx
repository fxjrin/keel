import { isOnPeg, meterPosition, priceVerdict, unitValueNumber } from '@/lib/peg'
import { cn } from '@/lib/utils'

interface PegMeterProps {
  deviationBps: number
  bandBps: number
  /** Text in the bubble above the marker, such as "10.8% too cheap". */
  bubble?: string
  size?: keyof typeof SIZES
  className?: string
}

// The large meter leaves room above the track for its bubble and names its zones below.
const SIZES = {
  lg: { frame: 'px-6 pt-11', track: 'h-4', marker: 'size-7 border-[6px]', labels: 'mt-3 text-sm' },
  md: { frame: 'px-3', track: 'h-3', marker: 'size-5 border-4', labels: null },
  sm: { frame: 'px-2', track: 'h-2.5', marker: 'size-4 border-[3px]', labels: null },
} as const

const percent = (position: number): string => `${50 + position * 50}%`

// Near either end the bubble hangs inward from the marker so it stays inside the card.
function bubbleAnchor(position: number): string {
  if (position < -0.6) return 'left-0 -translate-x-3'
  if (position > 0.6) return 'right-0 translate-x-3'
  return 'left-1/2 -translate-x-1/2'
}

/** A price meter: a green fair zone around the real rate, red sides and a marker for the pool. */
export function PegMeter({ deviationBps, bandBps, bubble, size = 'lg', className }: PegMeterProps) {
  const onPeg = isOnPeg(deviationBps, bandBps)
  const zone = meterPosition(bandBps)
  const look = SIZES[size]
  const position = meterPosition(deviationBps)
  return (
    <div
      role="img"
      aria-label={`Pool price: ${priceVerdict(deviationBps, bandBps).toLowerCase()}`}
      className={cn(look.frame, className)}
    >
      <div className={cn('relative', look.track)}>
        <div className="absolute inset-0 rounded-full bg-bad-4" />
        <div
          className="absolute inset-y-0 rounded-full bg-good-9"
          style={{ left: percent(-zone), right: percent(-zone) }}
        />
        <div
          className="absolute top-1/2 -translate-1/2 transition-[left] duration-700 ease-out motion-reduce:transition-none"
          style={{ left: percent(position) }}
        >
          {size === 'lg' && bubble && (
            <span
              className={cn(
                'absolute bottom-full mb-2 rounded-lg px-2.5 py-1 text-sm font-semibold whitespace-nowrap text-white transition-colors',
                bubbleAnchor(position),
                onPeg ? 'bg-good-9' : 'bg-bad-9',
              )}
            >
              {bubble}
            </span>
          )}
          <span
            className={cn(
              'block rounded-full border-background bg-background transition-colors',
              look.marker,
              onPeg ? 'ring-2 ring-good-11' : 'ring-2 ring-bad-11',
            )}
          >
            <span
              className={cn('block size-full rounded-full', onPeg ? 'bg-good-9' : 'bg-bad-9')}
            />
          </span>
        </div>
      </div>
      {look.labels && (
        <div className={cn('grid grid-cols-3 font-semibold text-muted-foreground', look.labels)}>
          <span>Too cheap</span>
          <span className="text-center text-good-11">Fair</span>
          <span className="text-right">Too pricey</span>
        </div>
      )}
    </div>
  )
}

interface PriceCompareProps {
  deviationBps: number
  bandBps: number
  currency: string | null
}

function Price({
  label,
  value,
  unit,
  bad,
}: {
  label: string
  value: string
  unit: string | null
  bad: boolean
}) {
  return (
    <div className="flex flex-col">
      <span className="text-sm font-semibold text-muted-foreground">{label}</span>
      <span
        className={cn(
          'text-3xl font-semibold tabular-nums transition-colors',
          bad && 'text-bad-11',
        )}
      >
        {value}
      </span>
      {unit && <span className="text-base font-semibold text-muted-foreground">{unit}</span>}
    </div>
  )
}

/** What one coin should be worth next to what the pool pays for it. */
export function PriceCompare({ deviationBps, bandBps, currency }: PriceCompareProps) {
  return (
    <div className="grid grid-cols-2 gap-4">
      <Price label="Should be worth" value={unitValueNumber(0)} unit={currency} bad={false} />
      <Price
        label="Pool pays"
        value={unitValueNumber(deviationBps)}
        unit={currency}
        bad={!isOnPeg(deviationBps, bandBps)}
      />
    </div>
  )
}
