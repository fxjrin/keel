import { TxLink } from '@/components/ExplorerLink'
import { PegMove } from '@/components/PegMove'
import { TokenAmount } from '@/components/TokenAmount'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { offByText } from '@/lib/peg'
import { cn } from '@/lib/utils'
import type { LaneConfig } from '@/testnet/config'
import type { LaneData } from '@/testnet/hooks'
import type { Pool } from '@/testnet/pools'
import { type Rebalance, bandAt, issuerGain } from '@/testnet/lane'
import { tokenText } from './amounts'

const timeFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  // The chart's time axis is in UTC, so the log matches it.
  timeZone: 'UTC',
})

const EDGE = 'first:pl-4 last:pr-4 md:first:pl-5 md:last:pr-5'

function whatKeelDid(r: Rebalance, lane: LaneConfig): string {
  const coin = lane.coin.code
  const quote = lane.quote.code
  return r.side === 'buy'
    ? `Bought ${tokenText(r.amountOut, coin)} for ${tokenText(r.amountIn, quote)}`
    : `Sold ${tokenText(r.amountIn, coin)} for ${tokenText(r.amountOut, quote)}`
}

const MAX_ROWS = 8

export function InterventionLog({ pool, data }: { pool: Pool; data: LaneData }) {
  const { lane, venue } = pool
  const rows = data.events
    .filter((e): e is Rebalance => e.kind === 'rebalance' && e.venueIdx === venue.idx)
    .sort((a, b) => b.ledger - a.ledger)
    .slice(0, MAX_ROWS)
  return (
    <section aria-labelledby="log" className="space-y-3">
      <h2 id="log" className="text-lg font-semibold">
        Keeper trades
      </h2>
      {rows.length === 0 ? (
        <div className="tile px-6 py-10 text-center">
          <p className="text-base font-medium text-muted-foreground">
            No keeper trades on this pool yet
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={cn(EDGE, 'hidden md:table-cell')}>Time (UTC)</TableHead>
                <TableHead className={EDGE}>What Keel did</TableHead>
                <TableHead className={cn(EDGE, 'hidden text-right sm:table-cell')}>
                  Issuer gain
                </TableHead>
                <TableHead className={cn(EDGE, 'hidden text-right md:table-cell')}>
                  Keeper reward
                </TableHead>
                <TableHead className={EDGE}>Transaction</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const gain = issuerGain(r)
                const received = r.side === 'buy' ? lane.coin : lane.quote
                return (
                  <TableRow key={`${r.txHash}-${r.venueIdx}`}>
                    <TableCell className={cn(EDGE, 'hidden md:table-cell')}>
                      {timeFormat.format(new Date(r.time * 1000))}
                    </TableCell>
                    <TableCell className={cn(EDGE, 'whitespace-normal')}>
                      <div>{whatKeelDid(r, lane)}</div>
                      <div className="text-sm text-muted-foreground">
                        From {offByText(r.s0Bps)} to {offByText(r.s1Bps)}
                        <span className="md:hidden">
                          , {timeFormat.format(new Date(r.time * 1000))} UTC
                        </span>
                      </div>
                      <PegMove
                        beforeBps={r.s0Bps}
                        afterBps={r.s1Bps}
                        bandBps={bandAt(data.mandate, r.time)}
                        className="mt-2 w-40"
                      />
                    </TableCell>
                    <TableCell
                      className={cn(
                        EDGE,
                        'hidden text-right font-medium sm:table-cell',
                        gain > 0n && 'text-positive',
                      )}
                    >
                      <TokenAmount bare raw={gain} token={lane.quote} sign={gain > 0n ? '+' : ''} />
                    </TableCell>
                    <TableCell className={cn(EDGE, 'hidden text-right md:table-cell')}>
                      <TokenAmount bare raw={r.bounty} token={received} />
                    </TableCell>
                    <TableCell className={EDGE}>
                      <TxLink hash={r.txHash} network="testnet" />
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  )
}
