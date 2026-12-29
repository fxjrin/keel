import { ChevronRightIcon } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { PegMeter } from '@/components/PegMeter'
import { ProtocolMark } from '@/components/ProtocolMark'
import { PoolPair } from '@/components/PoolPair'
import { type Stat, Stats } from '@/components/Stats'
import { TokenAmount } from '@/components/TokenAmount'
import { Skeleton } from '@/components/ui/skeleton'
import { formatBandPercent, formatInteger } from '@/lib/format'
import { currencyOfSymbol, isOnPeg, priceVerdict, unitValueNumber } from '@/lib/peg'
import { TABS, routeHref } from '@/lib/route'
import { cn } from '@/lib/utils'
import { type TestnetConfig, type Token, testnet } from '@/testnet/config'
import { type LaneState, useLane } from '@/testnet/hooks'
import { type Rebalance, dailyLeft, totals, venueLabel } from '@/testnet/lane'
import { type Pool, listPools } from '@/testnet/pools'
import { LaneNotice } from './LaneNotice'
import { PoolPage } from './PoolPage'
import { tokenText } from './amounts'

const trades = (state: LaneState): Rebalance[] =>
  state.status === 'ready'
    ? state.data.events.filter((e): e is Rebalance => e.kind === 'rebalance')
    : []

const COLUMNS =
  'lg:grid-cols-[minmax(0,1.5fr)_minmax(0,0.9fr)_minmax(0,1.5fr)_minmax(0,0.7fr)_7rem] lg:gap-6'

function PoolRow({ pool, state }: { pool: Pool; state: LaneState }) {
  const { lane, venue } = pool
  const currency = currencyOfSymbol(lane.fxSymbol)
  const data = state.status === 'ready' ? state.data : null
  const status = data?.statuses?.find((s) => s.address === venue.address)
  const fair = status ? isOnPeg(status.deviationBps, status.bandBps) : true
  const count = trades(state).filter((r) => r.venueIdx === venue.idx).length
  const pair = `${lane.coin.code} / ${lane.quote.code}`
  return (
    <li
      className={cn(
        'relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-4 px-4 py-5 transition-colors hover:bg-well has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-inset md:px-6',
        COLUMNS,
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <PoolPair
          coin={lane.coin.code}
          coinIssuer={lane.coin.issuer}
          quote={lane.quote.code}
          quoteIssuer={lane.quote.issuer}
        />
        <div className="min-w-0">
          <a
            href={routeHref('pools', pool.id)}
            aria-label={`${pair} on ${venueLabel(venue.kind)}`}
            className="block truncate text-lg font-semibold outline-none after:absolute after:inset-0"
          >
            {pair}
          </a>
          <p className="flex items-center gap-1.5 truncate text-muted-foreground">
            <ProtocolMark protocol={venue.kind} />
            <span>
              {venueLabel(venue.kind)}, {formatBandPercent(venue.feeBps)}
              <span className="max-sm:sr-only"> fee</span>
            </span>
          </p>
        </div>
      </div>
      <div className="text-right lg:text-left">
        {status ? (
          <>
            <p className="text-lg font-semibold">{unitValueNumber(status.deviationBps)}</p>
            <p className="text-muted-foreground">{currency}</p>
          </>
        ) : data ? (
          <p className="font-medium text-warning">Rate is old</p>
        ) : (
          <Skeleton className="h-10 w-20" />
        )}
      </div>
      <div className="max-lg:col-span-2">
        {status && (
          <div className="flex flex-col gap-1.5">
            <span className={cn('font-semibold', fair ? 'text-good-11' : 'text-bad-11')}>
              {priceVerdict(status.deviationBps, status.bandBps)}
            </span>
            <PegMeter
              deviationBps={status.deviationBps}
              bandBps={status.bandBps}
              size="sm"
              className="-mx-2"
            />
          </div>
        )}
      </div>
      <p className="text-lg font-semibold max-lg:hidden">{data && formatInteger(count)}</p>
      <span
        aria-hidden="true"
        className={cn(
          'flex items-center justify-end gap-1 font-semibold max-lg:hidden',
          fair && 'text-muted-foreground',
        )}
      >
        {fair || lane.id === 'a' ? 'Open' : 'Repair'}
        <ChevronRightIcon className="size-4" />
      </span>
    </li>
  )
}

function headline(states: readonly LaneState[], demo: LaneState, quote: Token): Stat[] {
  if (demo.status !== 'ready') {
    return [
      'Pools at a fair price',
      'Keeper trades, 7 days',
      'Demo treasury gained',
      'Budget left today',
    ].map((label) => ({ label, value: '-' }))
  }
  const { data } = demo
  const statuses = states.flatMap((s) => (s.status === 'ready' ? (s.data.statuses ?? []) : []))
  const fair = statuses.filter((s) => isOnPeg(s.deviationBps, s.bandBps)).length
  const { issuerGain, keeperRewards } = totals(trades(demo))
  return [
    { label: 'Pools at a fair price', value: `${fair} of ${statuses.length}` },
    { label: 'Keeper trades, 7 days', value: formatInteger(states.flatMap(trades).length) },
    {
      label: 'Demo treasury gained',
      value: <TokenAmount bare raw={issuerGain} token={quote} />,
      sub: `Keepers earned ${tokenText(keeperRewards, quote.code)}`,
    },
    {
      label: 'Budget left today',
      value: (
        <TokenAmount
          bare
          raw={dailyLeft(data.mandate, data.state, Math.floor(data.readAt / 1000))}
          token={quote}
        />
      ),
      sub: `Of ${tokenText(data.mandate.dailyCapQuote, quote.code)}`,
    },
  ]
}

function PoolList({ config }: { config: TestnetConfig }) {
  const demo = useLane(config, config.lanes.b)
  const circle = useLane(config, config.lanes.a)
  const pools = listPools(config)
  if (demo.status === 'error' && circle.status === 'error') {
    return (
      <LaneNotice title="Stellar testnet is not answering">
        {config.rpcUrl}, retrying every few seconds
      </LaneNotice>
    )
  }
  return (
    <div className="flex flex-col gap-6">
      <Stats label="Keel on testnet" items={headline([demo, circle], demo, config.lanes.b.quote)} />
      <section aria-label="Pools" className="overflow-hidden rounded-2xl border bg-card">
        <div
          aria-hidden="true"
          className={cn(
            'hidden border-b px-6 py-3 text-sm font-medium text-muted-foreground lg:grid',
            COLUMNS,
          )}
        >
          <span>Pool</span>
          <span>1 coin fetches</span>
          <span className="flex items-center gap-1.5">
            Against the
            <ProtocolMark protocol="reflector" />
            Reflector rate
          </span>
          <span>Keeper trades</span>
          <span />
        </div>
        <ul className="divide-y">
          {pools.map((pool) => (
            <PoolRow key={pool.id} pool={pool} state={pool.lane.id === 'b' ? demo : circle} />
          ))}
        </ul>
      </section>
    </div>
  )
}

export function PoolsPage({ poolId }: { poolId: string | null }) {
  const pool = testnet && listPools(testnet).find((p) => p.id === poolId)
  if (testnet && pool) return <PoolPage key={pool.id} config={testnet} pool={pool} />
  return (
    <>
      <PageHeader
        title="Pools"
        subtitle="Open a pool that is off its real rate, repair it and collect the reward."
        meta={<PageTabs label="Network" tabs={TABS.pools} current="pools" />}
      />
      {testnet?.keel ? (
        <PoolList config={testnet} />
      ) : (
        <LaneNotice title="Testnet setup not readable" />
      )}
    </>
  )
}
