import type { ReactNode } from 'react'

/** A whole-page state for a lane that cannot show live data yet. */
export function LaneNotice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div role="status" className="flex flex-col items-center gap-1 tile px-6 py-16 text-center">
      <p className="text-xl font-semibold">{title}</p>
      {children && <div className="text-sm text-muted-foreground">{children}</div>}
    </div>
  )
}
