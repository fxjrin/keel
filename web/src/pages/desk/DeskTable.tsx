import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactElement, useState } from 'react'
import type { DeskRow } from '@/api/types'
import { CoinAvatar } from '@/components/CoinAvatar'
import { Num } from '@/components/Num'
import { PegMeter } from '@/components/PegMeter'
import { ProtocolMark, protocolOf } from '@/components/ProtocolMark'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  BAND_BPS,
  DEFAULT_SORT,
  type Sort,
  type SortKey,
  nextSort,
  rowStatus,
  sortRows,
  venueName,
} from '@/lib/desk'
import { formatBandPercent, formatInteger, formatUsd } from '@/lib/format'
import { isOnPeg, offByText } from '@/lib/peg'
import { cn } from '@/lib/utils'
import { Missing, StateWord, pairText, priceText } from './cells'

type ColumnId = 'coin' | 'venue' | 'fair' | 'spot' | 'deviation' | 'toFair' | 'tvl' | 'trades'

interface Column {
  id: ColumnId
  label: string
  /** Smaller second line under the label. */
  source?: string
  hint: string
  numeric: boolean
  sort: SortKey | null
  /** Narrow screens keep the coin and the gap; wider ones add columns. */
  visibility: string
}

const COLUMNS: readonly Column[] = [
  {
    id: 'coin',
    label: 'Stablecoin',
    hint: 'The coin and the website of the company that issues it.',
    numeric: false,
    sort: 'coin',
    visibility: '',
  },
  {
    id: 'venue',
    label: 'Where it trades',
    hint: 'The Stellar exchange pool this price comes from.',
    numeric: false,
    sort: 'venue',
    visibility: 'hidden md:table-cell',
  },
  {
    id: 'fair',
    label: 'Real rate',
    source: 'Reflector',
    hint: 'What one coin should be worth, from the Reflector exchange-rate oracle.',
    numeric: true,
    sort: 'fair',
    visibility: 'hidden xl:table-cell',
  },
  {
    id: 'spot',
    label: 'Pool price',
    hint: 'What one coin costs in this pool right now.',
    numeric: true,
    sort: 'spot',
    visibility: 'hidden lg:table-cell',
  },
  {
    id: 'deviation',
    label: 'Off by',
    hint: `How far the pool price is from the real rate. Green on the line is within ${formatBandPercent(BAND_BPS)}; the dot is the pool.`,
    numeric: true,
    sort: 'deviation',
    visibility: '',
  },
  {
    id: 'toFair',
    label: 'Cost to fix',
    hint: 'Size of the one trade that brings this pool back to the real rate.',
    numeric: true,
    sort: 'toFair',
    visibility: 'hidden lg:table-cell',
  },
  {
    id: 'tvl',
    label: 'Pool size',
    hint: 'Total value held in the pool.',
    numeric: true,
    sort: 'tvl',
    visibility: 'hidden xl:table-cell',
  },
  {
    id: 'trades',
    label: 'Trades (7d)',
    hint: 'Swaps in this pool over the last 7 days.',
    numeric: true,
    sort: 'trades',
    visibility: 'hidden md:table-cell',
  },
]

const VISIBILITY = Object.fromEntries(COLUMNS.map((c) => [c.id, c.visibility])) as Readonly<
  Record<ColumnId, string>
>

const EDGE = 'first:pl-4 last:pr-4 md:first:pl-5 md:last:pr-5'
const ROW_MOTION = { duration: 0.15, ease: 'easeOut' } as const
const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const
const HEAD_CONTROL =
  'inline-flex h-full items-center gap-1 rounded-sm hover:text-foreground max-md:min-w-11 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

function HeadLabel({ column }: { column: Column }) {
  if (!column.source) return column.label
  return (
    <span className={cn('flex flex-col leading-tight', column.numeric && 'items-end')}>
      {column.label}
      <span className="font-normal text-gray-10">{column.source}</span>
    </span>
  )
}

function WithHint({ hint, trigger }: { hint: string; trigger: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={trigger} />
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  )
}

function HeaderRow({ sort, onSort }: { sort: Sort | null; onSort?: (key: SortKey) => void }) {
  return (
    <TableRow className="hover:bg-transparent">
      {COLUMNS.map((column) => {
        const active = sort !== null && column.sort === sort.key
        const Arrow = sort?.dir === 'asc' ? ArrowUpIcon : ArrowDownIcon
        const sortKey = column.sort
        return (
          <TableHead
            key={column.id}
            aria-sort={active ? ARIA_SORT[sort.dir] : undefined}
            className={cn(column.visibility, column.numeric && 'text-right', EDGE, 'h-12')}
          >
            {sortKey && onSort ? (
              <WithHint
                hint={column.hint}
                trigger={
                  <button
                    type="button"
                    onClick={() => onSort(sortKey)}
                    className={cn(
                      HEAD_CONTROL,
                      column.numeric && 'flex-row-reverse',
                      active && 'text-foreground',
                    )}
                  >
                    <HeadLabel column={column} />
                    {active && <Arrow className="size-3.5 shrink-0" aria-hidden="true" />}
                  </button>
                }
              />
            ) : (
              <WithHint
                hint={column.hint}
                trigger={
                  <span tabIndex={onSort ? 0 : -1} className={HEAD_CONTROL}>
                    <HeadLabel column={column} />
                  </span>
                }
              />
            )}
          </TableHead>
        )
      })}
    </TableRow>
  )
}

interface DeskTableProps {
  rows: readonly DeskRow[]
  /** Fade changed numbers in; false on the first load. */
  flash: boolean
  selectedId: string | null
  onSelect: (venueId: string) => void
}

export function DeskTable({ rows, flash, selectedId, onSelect }: DeskTableProps) {
  const [sort, setSort] = useState<Sort>(DEFAULT_SORT)
  const sorted = sortRows(rows, sort)

  return (
    <div className="overflow-hidden tile">
      <Table>
        <TableHeader>
          <HeaderRow sort={sort} onSort={(key) => setSort((s) => nextSort(s, key))} />
        </TableHeader>
        <TableBody>
          {sorted.map((row) => (
            <DeskTableRow
              key={row.venue_id}
              row={row}
              flash={flash}
              selected={row.venue_id === selectedId}
              onSelect={onSelect}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

interface DeskTableRowProps {
  row: DeskRow
  flash: boolean
  selected: boolean
  onSelect: (venueId: string) => void
}

function DeskTableRow({ row, flash, selected, onSelect }: DeskTableRowProps) {
  const venue = venueName(row.venue_kind)
  const status = rowStatus(row)

  return (
    <motion.tr
      layout="position"
      transition={ROW_MOTION}
      data-slot="table-row"
      data-selected={selected || undefined}
      onClick={() => onSelect(row.venue_id)}
      className="cursor-pointer border-b hover:bg-well has-[button:focus-visible]:bg-gray-2 data-[selected]:bg-gray-3"
    >
      <TableCell className={cn(EDGE, 'max-md:w-full max-md:max-w-0')}>
        <div className="flex items-center gap-3">
          <CoinAvatar code={row.coin} issuer={row.coin_issuer} />
          <div className="min-w-0">
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`${row.coin} on ${venue} ${pairText(row)}`}
              className="rounded-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
            >
              {row.coin}
            </button>
            <div className="truncate text-sm text-muted-foreground">
              <span className="md:hidden">{venue}</span>
              <span className="hidden md:inline">{row.coin_domain}</span>
            </div>
          </div>
        </div>
      </TableCell>
      <TableCell className={cn(VISIBILITY.venue, EDGE)}>
        <div className="flex items-center gap-1.5">
          <ProtocolMark protocol={protocolOf(row.venue_kind)} className="size-4 rounded-sm" />
          {venue}
        </div>
        <div className="text-sm text-muted-foreground">{pairText(row)} pool</div>
      </TableCell>
      <TableCell className={cn(VISIBILITY.fair, EDGE, 'text-right')}>
        <PriceValue value={priceText(row.fair_e14)} quote={row.quote} flash={flash} />
      </TableCell>
      <TableCell className={cn(VISIBILITY.spot, EDGE, 'text-right')}>
        <PriceValue value={priceText(row.spot_e14)} quote={row.quote} flash={flash} />
      </TableCell>
      <TableCell className={cn(VISIBILITY.deviation, EDGE, 'text-right')}>
        <OffByCell row={row} flash={flash} />
        <div className="text-sm">
          <StateWord status={status} />
        </div>
      </TableCell>
      <TableCell className={cn(VISIBILITY.toFair, EDGE, 'text-right')}>
        <UsdValue value={row.dollars_to_fair} flash={flash} />
      </TableCell>
      <TableCell className={cn(VISIBILITY.tvl, EDGE, 'text-right')}>
        <UsdValue value={row.tvl_usd} flash={flash} />
      </TableCell>
      <TableCell className={cn(VISIBILITY.trades, EDGE, 'text-right')}>
        <Num value={formatInteger(row.trades_7d)} flash={flash} />
      </TableCell>
    </motion.tr>
  )
}

function OffByCell({ row, flash }: { row: DeskRow; flash: boolean }) {
  if (row.deviation_bps === null) return <Missing />
  const onPeg = isOnPeg(row.deviation_bps, BAND_BPS)
  return (
    <div className="flex items-center justify-end gap-3">
      <PegMeter
        deviationBps={row.deviation_bps}
        bandBps={BAND_BPS}
        size="sm"
        className="w-20 shrink-0 max-[22rem]:hidden md:w-28"
      />
      <div className="min-w-24">
        <Num
          value={offByText(row.deviation_bps)}
          flash={flash}
          className={cn('font-medium', !onPeg && 'text-negative')}
        />
      </div>
    </div>
  )
}

function PriceValue({
  value,
  quote,
  flash,
}: {
  value: string | null
  quote: string
  flash: boolean
}) {
  if (value === null) return <Missing />
  return (
    <span>
      <Num value={value} flash={flash} />
      <span className="text-sm text-muted-foreground"> {quote}</span>
    </span>
  )
}

function UsdValue({ value, flash }: { value: number | null; flash: boolean }) {
  return value === null ? <Missing /> : <Num value={formatUsd(value)} flash={flash} />
}

const SKELETON_ROWS = 8

export function DeskTableSkeleton() {
  return (
    <div className="overflow-hidden tile" aria-busy="true">
      <Table>
        <TableHeader>
          <HeaderRow sort={null} />
        </TableHeader>
        <TableBody>
          {Array.from({ length: SKELETON_ROWS }, (_, i) => (
            <TableRow key={i}>
              {COLUMNS.map((column) => (
                <TableCell key={column.id} className={cn(column.visibility, EDGE)}>
                  {column.id === 'coin' ? (
                    <div className="flex items-center gap-3">
                      <Skeleton className="size-8 rounded-full" />
                      <div className="space-y-2">
                        <Skeleton className="h-4 w-12" />
                        <Skeleton className="h-3 w-20" />
                      </div>
                    </div>
                  ) : (
                    <Skeleton
                      className={cn('my-2 h-3.5', column.numeric ? 'ml-auto w-16' : 'w-24')}
                    />
                  )}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
