import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/button'
import { SEGMENT_GROUP_CLASS, cn, segmentClass } from '@/lib/utils'
import { showPanel, useConsole } from '@/testnet/console'
import { venueLabel } from '@/testnet/lane'
import type { Pool } from '@/testnet/pools'
import { COIN, QUOTE } from '@/testnet/setup'
import { GetTestMoney } from '../account/AccountPanel'
import { RepairForm } from './RepairForm'
import { TradeForm } from './TradeForm'

const MODES = [
  { id: 'repair', label: 'Repair' },
  { id: 'trade', label: 'Trade' },
] as const

/** One line of a quote, such as "Your reward  0.047 USDC". */
export function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-semibold">{children}</dd>
    </div>
  )
}

/** The main button, replaced by the step that is still missing before it can work. */
export function Gate({ action, children }: { action: string; children: ReactNode }) {
  const { session, balances } = useConsole()
  if (!session) {
    return (
      <Button size="lg" className="w-full" onClick={() => showPanel(true)}>
        Connect to {action}
      </Button>
    )
  }
  if (balances && balances.quote === 0n && balances.coin === 0n) return <GetTestMoney />
  return children
}

/** Where a visitor acts on a pool: call Keel as a keeper, or trade on the pool itself. */
export function ActionCard({ pool: { lane, venue } }: { pool: Pool }) {
  const [mode, setMode] = useState<(typeof MODES)[number]['id']>('repair')
  const { halted } = useConsole()
  if (lane.coin.sac !== COIN.sac) {
    return (
      <section
        aria-label="Act on this pool"
        className="flex flex-col gap-2 rounded-2xl border bg-card p-5"
      >
        <h2 className="text-lg font-semibold">Watch only</h2>
        <p className="text-muted-foreground">
          Strangers trade Circle's test {lane.coin.code} here at any price they like, so this pool
          can sit far off. Keel moves it back a little at a time, within a budget of 2 {QUOTE.code}{' '}
          a day. To repair a pool yourself, open one of the {COIN.code} pools.
        </p>
      </section>
    )
  }
  return (
    <section
      aria-label="Act on this pool"
      className="flex flex-col gap-5 rounded-2xl border bg-card p-5"
    >
      <div
        role="group"
        aria-label="Action"
        className={cn(SEGMENT_GROUP_CLASS, 'grid w-full grid-cols-2')}
      >
        {MODES.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={mode === id}
            onClick={() => setMode(id)}
            className={cn(segmentClass(mode === id), 'justify-center')}
          >
            {label}
          </button>
        ))}
      </div>
      {halted && (
        <p role="status" className="font-medium text-warning">
          {halted}
        </p>
      )}
      {mode === 'repair' ? (
        <RepairForm venueIdx={venue.idx} onTrade={() => setMode('trade')} />
      ) : (
        <TradeForm venueIdx={venue.idx} venueName={venueLabel(venue.kind)} />
      )}
    </section>
  )
}
