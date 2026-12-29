import { formatHours } from '@/lib/format'
import { cn } from '@/lib/utils'

interface HoursBarsProps {
  observedHours: number
  keptHours: number
  className?: string
}

// A sliver stays visible even for a few minutes next to a whole week.
const MIN_WIDTH_PERCENT = 1.5

function Bar({
  label,
  hours,
  max,
  good,
}: {
  label: string
  hours: number
  max: number
  good: boolean
}) {
  const width = max > 0 ? Math.max(MIN_WIDTH_PERCENT, (hours / max) * 100) : MIN_WIDTH_PERCENT
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-base font-semibold">{label}</span>
        <span
          className={cn(
            'text-xl font-semibold tabular-nums',
            good ? 'text-good-11' : 'text-bad-11',
          )}
        >
          {formatHours(hours)}
        </span>
      </div>
      <div className="h-4 rounded-full bg-gray-3">
        <div
          className={cn('h-full rounded-full', good ? 'bg-good-9' : 'bg-bad-9')}
          style={{ width: `${width}%` }}
        />
      </div>
    </div>
  )
}

/** Time a pool spent off its rate as it was, next to the same days with a Keel mandate. */
export function HoursBars({ observedHours, keptHours, className }: HoursBarsProps) {
  const max = Math.max(observedHours, keptHours)
  return (
    <div
      role="img"
      aria-label={`Off its rate ${formatHours(observedHours)}; with Keel ${formatHours(keptHours)}`}
      className={cn('flex flex-col gap-4', className)}
    >
      <Bar label="Off its rate, as it was" hours={observedHours} max={max} good={false} />
      <Bar label="Off its rate, with Keel" hours={keptHours} max={max} good />
    </div>
  )
}
