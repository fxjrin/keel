import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface Stat {
  label: string
  value: ReactNode
  sub?: string
  tone?: 'good' | 'bad' | undefined
}

/** A row of headline figures in one panel. */
export function Stats({ label, items }: { label: string; items: readonly Stat[] }) {
  return (
    <dl
      aria-label={label}
      className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border bg-border lg:grid-cols-4"
    >
      {items.map(({ label: name, value, sub, tone }) => (
        <div key={name} className="flex flex-col gap-1 bg-card p-4 md:p-5">
          <dt className="text-muted-foreground">{name}</dt>
          <dd
            className={cn(
              'text-lg font-semibold tracking-tight md:text-2xl',
              tone === 'good' && 'text-good-11',
              tone === 'bad' && 'text-bad-11',
            )}
          >
            {value}
          </dd>
          {sub && <dd className="text-sm text-muted-foreground">{sub}</dd>}
        </div>
      ))}
    </dl>
  )
}
