import { ChevronLeftIcon } from 'lucide-react'
import { ContractLink } from '@/components/ExplorerLink'
import { PegMeter } from '@/components/PegMeter'
import { ProtocolMark } from '@/components/ProtocolMark'
import { PoolPair } from '@/components/PoolPair'
import { Skeleton } from '@/components/ui/skeleton'
import { formatBandPercent, formatPercent } from '@/lib/format'
import { currencyOfSymbol, currencyPhrase, isOnPeg, priceVerdict, unitValueNumber } from '@/lib/peg'
import { routeHref } from '@/lib/route'
import { cn } from '@/lib/utils'
import type { LaneConfig, TestnetConfig } from '@/testnet/config'
import { useFreshConsole } from '@/testnet/console'
import { type LaneData, useLane } from '@/testnet/hooks'
import { type HaltReason, type MandateView, venueLabel } from '@/testnet/lane'
import type { Pool } from '@/testnet/pools'
import { COIN } from '@/testnet/setup'
import { ActionCard } from './ActionCard'
import { InterventionLog } from './InterventionLog'
import { LaneNotice } from './LaneNotice'
import { PoolChart } from './PoolChart'
import { TreasuryPanel } from './TreasuryPanel'

interface Price {
  bps: number
  band: number
}

function haltText(reason: HaltReason, mandate: MandateView, currency: string): string {
  switch (reason) {
    case 'stale-oracle':
      return `The Reflector rate is more than ${Math.round(mandate.maxAgeS / 60)} minutes old, so keepers wait.`
    case 'quote-depeg':
      return `${mandate.quoteSymbol} is more than ${formatBandPercent(mandate.quoteDepegBps ?? 0)} away from one dollar, so keepers wait.`
    case 'source-gap':
      return `Reflector's two rates for ${currency} disagree by more than ${formatPercent(mandate.maxSourceGapBps)}, so keepers wait.`
    case 'price-unavailable':
      return 'Reflector has no rate right now, so keepers wait.'
  }
}

function Halted({ reason, mandate }: { reason: HaltReason; mandate: MandateView }) {
  return (
    <p role="status" className="rounded-2xl border bg-card p-6 text-lg">
      <span className="font-semibold text-warning">Keepers paused.</span>{' '}
      {haltText(reason, mandate, currencyPhrase(currencyOfSymbol(mandate.fxSymbol)))}
    </p>
  )
}

function PriceNow({ lane, price }: { lane: LaneConfig; price: Price }) {
  const fair = isOnPeg(price.bps, price.band)
  return (
    <section
      aria-label="Pool price"
      className="grid items-center gap-6 rounded-2xl border bg-card p-5 md:grid-cols-2 md:gap-10 md:p-6"
    >
      <div>
        <p className="text-muted-foreground">1 {lane.coin.code} fetches</p>
        <p
          className={cn(
            'text-4xl font-semibold tracking-tight transition-colors md:text-5xl',
            fair ? 'text-good-11' : 'text-bad-11',
          )}
        >
          {unitValueNumber(price.bps)}
        </p>
        <p className="text-lg text-muted-foreground">{currencyOfSymbol(lane.fxSymbol)}</p>
        <p className="mt-3 flex items-center gap-1.5 text-sm text-muted-foreground">
          <ProtocolMark protocol="reflector" />
          Real rate from Reflector
        </p>
      </div>
      <div className="flex flex-col gap-3">
        <p className={cn('text-xl font-semibold', fair ? 'text-good-11' : 'text-bad-11')}>
          {priceVerdict(price.bps, price.band)}
        </p>
        <PegMeter deviationBps={price.bps} bandBps={price.band} size="md" className="-mx-3" />
        <p className="text-muted-foreground">
          {fair
            ? 'Inside the range the issuer allows. Keel waits.'
            : 'Outside the range the issuer allows. Any keeper may repair it.'}
        </p>
      </div>
    </section>
  )
}

/** The account's own read is newer than the poll right after an action. */
function usePrice({ lane, venue }: Pool, data: LaneData | null): Price | null {
  const { pools } = useFreshConsole()
  const own = lane.coin.sac === COIN.sac ? pools?.[venue.idx] : undefined
  if (own) return { bps: Number(own.deviationBps), band: Number(own.bandBps) }
  const status = data?.statuses?.find((s) => s.address === venue.address)
  return status ? { bps: status.deviationBps, band: status.bandBps } : null
}

export function PoolPage({ config, pool }: { config: TestnetConfig; pool: Pool }) {
  const { lane, venue } = pool
  const state = useLane(config, lane)
  const data = state.status === 'ready' ? state.data : null
  const price = usePrice(pool, data)
  return (
    <div className="flex flex-col gap-6 md:gap-8">
      <header className="flex flex-col gap-4">
        <a
          href={routeHref('pools')}
          className="inline-flex w-fit items-center gap-1 rounded-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronLeftIcon className="size-4" aria-hidden="true" />
          All pools
        </a>
        <div className="flex flex-wrap items-center gap-4">
          <PoolPair
            size="lg"
            coin={lane.coin.code}
            coinIssuer={lane.coin.issuer}
            quote={lane.quote.code}
            quoteIssuer={lane.quote.issuer}
          />
          <div>
            <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
              {lane.coin.code} / {lane.quote.code}
            </h1>
            <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
              <ProtocolMark protocol={venue.kind} />
              {venueLabel(venue.kind)} pool, {formatBandPercent(venue.feeBps)} fee
              <ContractLink id={venue.address} network="testnet" />
            </p>
          </div>
        </div>
      </header>
      {state.status === 'error' ? (
        <LaneNotice title="Stellar testnet is not answering">
          {config.rpcUrl}, retrying every few seconds
        </LaneNotice>
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
          {data?.halt ? (
            <Halted reason={data.halt} mandate={data.mandate} />
          ) : price ? (
            <PriceNow lane={lane} price={price} />
          ) : (
            <Skeleton className="h-44 w-full rounded-2xl" />
          )}
          <div className="lg:sticky lg:top-24 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            <ActionCard pool={pool} />
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            {data ? (
              <>
                <PoolChart pool={pool} data={data} />
                <InterventionLog pool={pool} data={data} />
                <TreasuryPanel config={config} lane={lane} data={data} />
              </>
            ) : (
              <Skeleton className="h-96 w-full rounded-2xl" />
            )}
          </div>
        </div>
      )}
    </div>
  )
}
