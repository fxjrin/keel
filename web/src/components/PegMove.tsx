import { isOnPeg, meterPosition, offByText } from '@/lib/peg'
import { cn } from '@/lib/utils'

interface PegMoveProps {
  beforeBps: number
  afterBps: number
  bandBps: number
  className?: string
}

const percent = (bps: number): string => `${50 + meterPosition(bps) * 50}%`

/** One trade on a small meter: a hollow dot where the price was and a solid dot where it ended. */
export function PegMove({ beforeBps, afterBps, bandBps, className }: PegMoveProps) {
  const zone = meterPosition(bandBps)
  const left = Math.min(beforeBps, afterBps)
  const right = Math.max(beforeBps, afterBps)
  const landed = isOnPeg(afterBps, bandBps)
  return (
    <div
      role="img"
      aria-label={`Price moved from ${offByText(beforeBps)} to ${offByText(afterBps)}`}
      className={className}
    >
      <div className="relative h-2.5">
        <div className="absolute inset-0 rounded-full bg-bad-4" />
        <div
          className="absolute inset-y-0 rounded-full bg-good-9"
          style={{ left: `${50 - zone * 50}%`, right: `${50 - zone * 50}%` }}
        />
        <div
          className="absolute top-1/2 h-1 -translate-y-1/2 bg-gray-12"
          style={{ left: percent(left), width: `calc(${percent(right)} - ${percent(left)})` }}
        />
        <span
          className="absolute top-1/2 size-4 -translate-1/2 rounded-full border-[3px] border-bad-9 bg-background"
          style={{ left: percent(beforeBps) }}
        />
        <span
          className={cn(
            'absolute top-1/2 size-4 -translate-1/2 rounded-full border-[3px] border-background',
            landed ? 'bg-good-9 ring-2 ring-good-11' : 'bg-bad-9 ring-2 ring-bad-11',
          )}
          style={{ left: percent(afterBps) }}
        />
      </div>
    </div>
  )
}
