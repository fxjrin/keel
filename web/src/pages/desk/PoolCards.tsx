import { ArrowLeftRightIcon, DropletsIcon, type LucideIcon, WrenchIcon } from 'lucide-react'
import type { DeskRow } from '@/api/types'
import { CoinAvatar } from '@/components/CoinAvatar'
import { PegMeter } from '@/components/PegMeter'
import { ProtocolMark, protocolOf } from '@/components/ProtocolMark'
import { Skeleton } from '@/components/ui/skeleton'
import { BAND_BPS, rowStatus, venueName } from '@/lib/desk'
import { formatInteger, formatUsd } from '@/lib/format'
import {
  coinName,
  currencyOfCoin,
  isOnPeg,
  offByText,
  priceVerdict,
  unitValueText,
} from '@/lib/peg'
import { cn } from '@/lib/utils'
import { StatusText, pairText } from './cells'
import type { PoolGroup } from './groups'

function Stat({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        {label}
      </span>
      <span className="text-base font-semibold break-words tabular-nums">{value}</span>
    </div>
  )
}

function fixValue(row: DeskRow): string {
  if (rowStatus(row).kind === 'on-peg') return 'Nothing'
  if (row.side_to_fair === 'buy' && row.dollars_to_fair !== null) {
    return `Buy ${formatUsd(row.dollars_to_fair)}`
  }
  if (row.side_to_fair === 'sell' && row.dollars_to_fair !== null) {
    return `Sell ${formatUsd(row.dollars_to_fair)}`
  }
  return row.side_to_fair === 'none' ? 'Nothing' : '-'
}

/** "1 NGNC fetches 0.892 naira", or the gap to the real rate when the currency is unknown. */
function valueLine(row: DeskRow, bps: number): string {
  const currency = currencyOfCoin(row.coin)
  return currency === null
    ? `${offByText(bps)} the real rate`
    : `1 ${row.coin} fetches ${unitValueText(bps, currency)}`
}

function Verdict({ row }: { row: DeskRow }) {
  const status = rowStatus(row)
  const bps = row.deviation_bps
  if (bps === null || (status.kind !== 'on-peg' && status.kind !== 'off-peg')) {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-2xl font-semibold text-muted-foreground">No verdict</span>
        <span className="text-base">
          <StatusText status={status} />
        </span>
      </div>
    )
  }
  return (
    <>
      <div className="flex flex-col gap-0.5">
        <span
          className={cn(
            'text-2xl font-semibold',
            isOnPeg(bps, BAND_BPS) ? 'text-good-11' : 'text-bad-11',
          )}
        >
          {priceVerdict(bps, BAND_BPS)}
        </span>
        <span className="text-base text-muted-foreground">{valueLine(row, bps)}</span>
      </div>
      <PegMeter deviationBps={bps} bandBps={BAND_BPS} size="md" />
    </>
  )
}

interface PoolCardProps {
  row: DeskRow
  selected: boolean
  onSelect: (venueId: string) => void
}

function PoolCard({ row, selected, onSelect }: PoolCardProps) {
  const venue = venueName(row.venue_kind)
  return (
    <div
      data-selected={selected || undefined}
      className="tile relative flex flex-col gap-4 p-5 transition-colors has-[button:hover]:bg-gray-2 has-[button:focus-visible]:ring-2 has-[button:focus-visible]:ring-ring data-[selected]:bg-gray-3"
    >
      <div className="flex w-full items-center gap-3">
        <CoinAvatar code={row.coin} issuer={row.coin_issuer} className="size-10" />
        <div className="flex min-w-0 flex-col">
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={`${row.coin} on ${venue} ${pairText(row)}`}
            onClick={() => onSelect(row.venue_id)}
            className="truncate text-left text-lg font-semibold outline-none after:absolute after:inset-0 after:rounded-2xl"
          >
            {coinName(row.coin, row.coin_domain)}
          </button>
          <span className="truncate text-sm text-muted-foreground">{row.coin_domain}</span>
        </div>
        <div className="ml-auto flex shrink-0 flex-col text-right">
          <span className="flex items-center justify-end gap-1.5 text-base font-semibold">
            <ProtocolMark protocol={protocolOf(row.venue_kind)} />
            {venue}
          </span>
          <span className="text-sm text-muted-foreground">{pairText(row)}</span>
        </div>
      </div>
      <Verdict row={row} />
      <div className="mt-auto grid w-full grid-cols-3 gap-3 border-t-2 pt-4">
        <Stat icon={WrenchIcon} label="To fix" value={fixValue(row)} />
        <Stat
          icon={DropletsIcon}
          label="Pool size"
          value={row.tvl_usd === null ? '-' : formatUsd(row.tvl_usd)}
        />
        <Stat icon={ArrowLeftRightIcon} label="Trades, 7d" value={formatInteger(row.trades_7d)} />
      </div>
    </div>
  )
}

const GROUP_TONE = {
  off: 'bg-bad-3 text-bad-11',
  fair: 'bg-good-3 text-good-11',
  unchecked: 'bg-gray-3 text-muted-foreground',
} as const

interface PoolCardsProps {
  groups: readonly PoolGroup[]
  selectedId: string | null
  onSelect: (venueId: string) => void
}

/** Every pool as a card with a verdict and a price meter, grouped by verdict. */
export function PoolCards({ groups, selectedId, onSelect }: PoolCardsProps) {
  return (
    <div className="flex flex-col gap-10">
      {groups
        .filter((group) => group.rows.length > 0)
        .map((group) => (
          <section key={group.id} aria-label={group.title} className="flex flex-col gap-4">
            <h2 className="flex items-center gap-3 text-xl font-semibold">
              {group.title}
              <span
                className={cn(
                  'rounded-full px-3 py-0.5 text-base font-semibold tabular-nums',
                  GROUP_TONE[group.id],
                )}
              >
                {formatInteger(group.rows.length)}
              </span>
            </h2>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {group.rows.map((row) => (
                <PoolCard
                  key={row.venue_id}
                  row={row}
                  selected={row.venue_id === selectedId}
                  onSelect={onSelect}
                />
              ))}
            </div>
          </section>
        ))}
    </div>
  )
}

const SKELETON_CARDS = 6

export function PoolCardsSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <Skeleton className="h-40 w-full rounded-2xl" />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: SKELETON_CARDS }, (_, i) => (
          <Skeleton key={i} className="h-64 rounded-2xl" />
        ))}
      </div>
    </div>
  )
}
