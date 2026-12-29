import type { ReactNode } from 'react'
import { AccountLink } from '@/components/ExplorerLink'
import { TokenAmount } from '@/components/TokenAmount'
import { routeHref } from '@/lib/route'
import { LINK_CLASS, cn } from '@/lib/utils'
import type { LaneConfig, TestnetConfig } from '@/testnet/config'
import type { LaneData } from '@/testnet/hooks'
import { type Rebalance, dailyLeft, totals } from '@/testnet/lane'
import { units } from '../mandate/sentence'
import { tokenText } from './amounts'

function Held({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl bg-well p-3">
      <span className="text-sm font-semibold text-muted-foreground">{label}</span>
      <span className="text-base font-semibold break-words tabular-nums">{children}</span>
    </div>
  )
}

/** Share of the daily cap still unspent, in percent. */
function leftPercent(left: bigint, cap: bigint): number {
  if (cap <= 0n) return 0
  return Number((left * 1000n) / cap) / 10
}

interface TreasuryPanelProps {
  config: TestnetConfig
  lane: LaneConfig
  data: LaneData
}

export function TreasuryPanel({ config, lane, data }: TreasuryPanelProps) {
  const rebalances = data.events.filter((e): e is Rebalance => e.kind === 'rebalance')
  const sum = totals(rebalances)
  const left = dailyLeft(data.mandate, data.state, Math.floor(data.readAt / 1000))
  const quote = lane.quote.code
  const trades = `${rebalances.length} keeper ${rebalances.length === 1 ? 'trade' : 'trades'}`
  return (
    <section aria-labelledby="treasury" className="tile flex flex-col gap-5 p-5">
      <div className="flex flex-col gap-0.5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="treasury" className="text-lg font-semibold">
            Treasury
          </h2>
          <AccountLink id={config.treasury} network="testnet" />
        </div>
        <p className="text-sm text-muted-foreground">
          Funds stay here; Keel draws only what each trade needs.
        </p>
      </div>
      <div className="flex flex-col">
        <span className="text-sm font-semibold text-muted-foreground">
          Issuer gain at the real rate
        </span>
        <span
          className={cn(
            'text-3xl font-semibold tabular-nums',
            sum.issuerGain > 0n && 'text-good-11',
          )}
        >
          <TokenAmount
            raw={sum.issuerGain}
            token={lane.quote}
            sign={sum.issuerGain > 0n ? '+' : ''}
          />
        </span>
        <span className="text-sm text-muted-foreground">
          From {trades} in the last week; keepers earned {tokenText(sum.keeperRewards, quote)}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="font-semibold text-muted-foreground">Daily budget left</span>
          <span className="font-semibold tabular-nums">
            <TokenAmount raw={left} token={lane.quote} /> of {units(data.mandate.dailyCapQuote)}
          </span>
        </div>
        <div className="h-3 rounded-full bg-gray-3">
          <div
            className="h-full rounded-full bg-good-9"
            style={{ width: `${leftPercent(left, data.mandate.dailyCapQuote)}%` }}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Held label={`${lane.coin.code} held`}>
          <TokenAmount bare raw={data.balances.coin} token={lane.coin} />
        </Held>
        <Held label={`${quote} held`}>
          <TokenAmount bare raw={data.balances.quote} token={lane.quote} />
        </Held>
      </div>
      <p className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Mandate</span>
        <a
          href={routeHref('rules')}
          className={cn(
            LINK_CLASS,
            'shrink-0 font-semibold',
            data.state.paused ? 'text-warning' : 'text-good-11',
          )}
        >
          {data.state.paused ? 'Paused' : 'Active'}
        </a>
      </p>
    </section>
  )
}
