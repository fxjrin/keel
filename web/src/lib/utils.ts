import { cn } from 'cn'

export { cn }

/** Links stay ink-colored with an underline, so color keeps meaning on-peg or off-peg only. */
export const LINK_CLASS =
  'rounded-sm underline decoration-gray-8 underline-offset-4 hover:decoration-gray-12 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

/** A row of segments where one is current, such as a view or coin switch. */
export const SEGMENT_GROUP_CLASS = 'inline-flex w-fit gap-1 rounded-xl bg-gray-3 p-1'

export const segmentClass = (active: boolean): string =>
  cn(
    'inline-flex h-9 items-center gap-2 rounded-lg px-4 text-base max-[22rem]:px-3 font-semibold text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
    active && 'bg-card text-foreground shadow-sm dark:bg-gray-5',
  )
