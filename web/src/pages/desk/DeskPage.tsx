import { LayoutGridIcon, TableIcon } from 'lucide-react'
import { useState } from 'react'
import { deskApi } from '@/api'
import { type DeskState, useDesk, useNow } from '@/api/hooks'
import type { DeskSnapshot } from '@/api/types'
import { ApiDown } from '@/components/ApiDown'
import { TechDetails } from '@/components/Disclosure'
import { LedgerLink } from '@/components/ExplorerLink'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { Stats } from '@/components/Stats'
import { isSnapshotStale } from '@/lib/desk'
import { formatAge, formatInteger } from '@/lib/format'
import { TABS } from '@/lib/route'
import { SEGMENT_GROUP_CLASS, segmentClass } from '@/lib/utils'
import { DeskTable, DeskTableSkeleton } from './DeskTable'
import { PoolCards, PoolCardsSkeleton } from './PoolCards'
import { VenueSheet } from './VenueSheet'
import { type GroupId, groupPools } from './groups'

const CLOCK_MS = 10_000

const GROUP_TONE = { off: 'bad', fair: 'good', unchecked: undefined } as const satisfies Record<
  GroupId,
  'good' | 'bad' | undefined
>

type View = 'cards' | 'table'

const VIEWS = [
  { id: 'cards', label: 'Cards', icon: LayoutGridIcon },
  { id: 'table', label: 'Table', icon: TableIcon },
] as const

function ViewSwitch({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  return (
    <div role="group" aria-label="View" className={SEGMENT_GROUP_CLASS}>
      {VIEWS.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={view === id}
          onClick={() => onChange(id)}
          className={segmentClass(view === id)}
        >
          <Icon className="size-4" aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  )
}

export function DeskPage() {
  const { state, retry } = useDesk(deskApi)
  const now = useNow(CLOCK_MS)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [view, setView] = useState<View>('table')
  const rows = state.status === 'ready' ? state.snapshot.rows : []
  const selected = rows.find((row) => row.venue_id === selectedId) ?? null

  return (
    <>
      <PageHeader
        title="Pools"
        subtitle="Every local-currency stablecoin pool on Stellar mainnet, checked against the real exchange rate."
        meta={
          <div className="flex flex-col gap-3">
            <PageTabs label="Network" tabs={TABS.pools} current="market" />
            {state.status === 'ready' && <DeskMeta state={state} now={now} />}
          </div>
        }
      />
      <DeskBody
        state={state}
        now={now}
        view={view}
        onViewChange={setView}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onRetry={retry}
      />
      <VenueSheet row={selected} now={now} onClose={() => setSelectedId(null)} />
    </>
  )
}

interface DeskBodyProps {
  state: DeskState
  now: number
  view: View
  onViewChange: (view: View) => void
  selectedId: string | null
  onSelect: (venueId: string) => void
  onRetry: () => void
}

function DeskBody({
  state,
  now,
  view,
  onViewChange,
  selectedId,
  onSelect,
  onRetry,
}: DeskBodyProps) {
  if (state.status === 'loading') {
    return view === 'cards' ? <PoolCardsSkeleton /> : <DeskTableSkeleton />
  }
  if (state.status === 'down') {
    return <ApiDown error={state.error} retrying={state.retrying} onRetry={onRetry} />
  }
  const { snapshot } = state
  const groups = groupPools(snapshot.rows)
  return (
    <div className="flex flex-col gap-6">
      {isSnapshotStale(snapshot.updated_at, now) && <StaleNotice snapshot={snapshot} now={now} />}
      {snapshot.rows.length === 0 ? (
        <div className="tile px-6 py-16 text-center">
          <p className="text-base font-medium">No pools sampled yet</p>
        </div>
      ) : (
        <>
          <section aria-label="Scoreboard">
            <Stats
              label="Mainnet pools"
              items={[
                { label: 'Pools checked', value: formatInteger(snapshot.rows.length) },
                ...groups.map(({ id, title, rows }) => ({
                  label: title,
                  value: formatInteger(rows.length),
                  tone: GROUP_TONE[id],
                })),
              ]}
            />
          </section>
          <ViewSwitch view={view} onChange={onViewChange} />
          {view === 'cards' ? (
            <PoolCards groups={groups} selectedId={selectedId} onSelect={onSelect} />
          ) : (
            <DeskTable
              rows={snapshot.rows}
              flash={state.revision > 1}
              selectedId={selectedId}
              onSelect={onSelect}
            />
          )}
        </>
      )}
    </div>
  )
}

const secondsSince = (iso: string, now: number): number => (now - Date.parse(iso)) / 1000

function DeskMeta({ state, now }: { state: Extract<DeskState, { status: 'ready' }>; now: number }) {
  const { snapshot, refreshError } = state
  const age = formatAge(secondsSince(snapshot.updated_at, now))
  return (
    <div className="flex flex-col">
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span>Updated {age} ago</span>
        {snapshot.rows.some((row) => row.weekend) && <span>FX markets closed for the weekend</span>}
        {refreshError && <span className="font-medium text-warning">Not refreshing</span>}
      </p>
      <TechDetails>
        <span className="text-muted-foreground">{snapshot.rows.length} pools sampled</span>
        <span className="text-muted-foreground">
          Ledger <LedgerLink ledger={snapshot.ledger}>{formatInteger(snapshot.ledger)}</LedgerLink>
        </span>
        <span className="text-muted-foreground">Real rates from Reflector</span>
      </TechDetails>
    </div>
  )
}

function StaleNotice({ snapshot, now }: { snapshot: DeskSnapshot; now: number }) {
  return (
    <div role="status" className="tile px-4 py-3 text-base">
      <span className="font-medium text-warning">Stale data</span>
      <span className="text-muted-foreground">
        : last sample {formatAge(secondsSince(snapshot.updated_at, now))} ago, at ledger{' '}
        {formatInteger(snapshot.ledger)}
      </span>
    </div>
  )
}
