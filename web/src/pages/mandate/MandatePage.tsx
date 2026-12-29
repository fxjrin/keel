import {
  ClockIcon,
  HandCoinsIcon,
  LayersIcon,
  type LucideIcon,
  ReceiptIcon,
  TargetIcon,
  WalletIcon,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { AccountLink, ContractLink } from '@/components/ExplorerLink'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { Skeleton } from '@/components/ui/skeleton'
import { formatBandPercent } from '@/lib/format'
import { TABS, routeHref } from '@/lib/route'
import { LINK_CLASS, cn } from '@/lib/utils'
import { type LaneConfig, type LaneId, type TestnetConfig, testnet } from '@/testnet/config'
import { type MandateBundle, useMandates } from '@/testnet/hooks'
import { dailyLeft, venueLabel } from '@/testnet/lane'
import { tokenText } from '../pools/amounts'
import { LaneNotice } from '../pools/LaneNotice'
import { mandateSentence, units } from './sentence'

const LANE_NAME: Readonly<Record<LaneId, string>> = { a: 'Circle EURC demo', b: 'tBRL demo' }

export function MandatePage() {
  return (
    <>
      <PageHeader
        title="For issuers"
        subtitle="The limits each issuer signed. Keel enforces them on every trade, so keepers can only act inside them."
        meta={<PageTabs label="Issuers" tabs={TABS.issuers} current="rules" />}
      />
      <MandateBody config={testnet} />
    </>
  )
}

function MandateBody({ config }: { config: TestnetConfig | null }) {
  if (!config) return <LaneNotice title="Testnet setup not readable" />
  if (!config.keel) return <LaneNotice title="Contract not deployed yet" />
  const lanes = [config.lanes.b, config.lanes.a].filter((lane) => lane.mandateId !== null)
  if (lanes.length === 0) return <LaneNotice title="No mandates signed yet" />
  return <MandateList config={config} lanes={lanes} />
}

function MandateList({ config, lanes }: { config: TestnetConfig; lanes: LaneConfig[] }) {
  const state = useMandates(
    config,
    lanes.flatMap((lane) => (lane.mandateId === null ? [] : [lane.mandateId])),
  )
  if (state.status === 'loading') {
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" aria-busy="true">
        {lanes.map((lane) => (
          <Skeleton key={lane.id} className="h-96 w-full rounded-xl" />
        ))}
      </div>
    )
  }
  if (state.status === 'error') return <LaneNotice title="Stellar testnet is not answering" />
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {lanes.map((lane) => {
        const bundle = lane.mandateId === null ? undefined : state.bundles.get(lane.mandateId)
        return bundle ? (
          <MandateCard
            key={lane.id}
            config={config}
            lane={lane}
            bundle={bundle}
            readAt={state.readAt}
          />
        ) : null
      })}
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-10 items-start justify-between gap-4 border-b py-2 last:border-0">
      <dt className="shrink-0 text-sm text-muted-foreground max-sm:max-w-28">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  )
}

interface RuleProps {
  icon: LucideIcon
  label: string
  value: string
  sub: string
  /** Share of the value already used, drawn as a bar. */
  used?: number
}

function Rule({ icon: Icon, label, value, sub, used }: RuleProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl bg-well p-4">
      <span className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        {label}
      </span>
      <span className="text-xl font-semibold break-words tabular-nums md:text-2xl">{value}</span>
      {used !== undefined && (
        <span className="h-2 rounded-full bg-gray-4">
          <span
            className="block h-full rounded-full bg-good-9"
            style={{ width: `${Math.max(0, 100 - used)}%` }}
          />
        </span>
      )}
      <span className="text-sm text-muted-foreground">{sub}</span>
    </div>
  )
}

const usedPercent = (spent: bigint, cap: bigint): number =>
  cap > 0n ? Number((spent * 1000n) / cap) / 10 : 0

interface MandateCardProps {
  config: TestnetConfig
  lane: LaneConfig
  bundle: MandateBundle
  readAt: number
}

function MandateCard({ config, lane, bundle, readAt }: MandateCardProps) {
  const { mandate, state } = bundle
  const token = (sac: string): string => config.tokens.find((t) => t.sac === sac)?.code ?? sac
  const coin = token(mandate.coin)
  const quote = token(mandate.quote)
  const left = dailyLeft(mandate, state, Math.floor(readAt / 1000))
  const cross = mandate.crossSymbol
    ? `, checked against Reflector ${mandate.crossSymbol} within ${formatBandPercent(mandate.maxSourceGapBps)}`
    : ''
  return (
    <section aria-labelledby={`mandate-${lane.id}`} className="flex flex-col gap-5 tile p-5 md:p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={`mandate-${lane.id}`} className="text-lg font-semibold">
          <a href={routeHref('pools')} className={LINK_CLASS}>
            {LANE_NAME[lane.id]}
          </a>
        </h2>
        <span className={cn('font-semibold', state.paused ? 'text-warning' : 'text-good-11')}>
          {state.paused ? 'Paused' : 'Active'}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
        <Rule
          icon={TargetIcon}
          label="Allowed drift"
          value={formatBandPercent(mandate.bandBps)}
          sub={
            mandate.weekendBandBps === mandate.bandBps
              ? 'Every day'
              : `${formatBandPercent(mandate.weekendBandBps)} on weekends`
          }
        />
        <Rule
          icon={WalletIcon}
          label="Daily budget"
          value={`${units(mandate.dailyCapQuote)} ${quote}`}
          sub={`${tokenText(mandate.dailyCapQuote - left, quote)} spent today`}
          used={usedPercent(mandate.dailyCapQuote - left, mandate.dailyCapQuote)}
        />
        <Rule
          icon={ReceiptIcon}
          label="Largest trade"
          value={`${units(mandate.maxTradeQuote)} ${quote}`}
          sub="Per keeper call"
        />
        <Rule
          icon={HandCoinsIcon}
          label="Keeper reward"
          value={formatBandPercent(mandate.keeperShareBps)}
          sub={`Of the gain, at most ${units(mandate.keeperCapQuote)} ${quote}`}
        />
        <Rule
          icon={ClockIcon}
          label="Rate age"
          value={`${Math.round(mandate.maxAgeS / 60)} min`}
          sub="Oldest Reflector rate allowed"
        />
        <Rule
          icon={LayersIcon}
          label="Pools"
          value={String(mandate.venues.length)}
          sub={mandate.venues.map((venue) => venueLabel(venue.kind)).join(', ')}
        />
      </div>
      <p className="text-base text-muted-foreground">{mandateSentence(mandate, coin, quote)}</p>
      <dl>
        <Row label="Real rate">
          Reflector {mandate.fxSymbol} / Reflector {mandate.quoteSymbol}
          {cross}
        </Row>
        <Row label="Pools">
          <ul className="space-y-1">
            {mandate.venues.map((venue) => {
              const fee = lane.venues.find((v) => v.address === venue.address)?.feeBps
              return (
                <li key={venue.address} className="flex flex-wrap items-center justify-end gap-x-2">
                  <span>
                    {venueLabel(venue.kind)} {coin}/{quote}
                    {fee === undefined ? '' : `, ${formatBandPercent(fee)} fee`}
                  </span>
                  <ContractLink id={venue.address} network="testnet" />
                </li>
              )
            })}
          </ul>
        </Row>
        {mandate.quoteDepegBps !== null && (
          <Row label={`${quote} must stay within`}>
            {formatBandPercent(mandate.quoteDepegBps)} of one dollar
          </Row>
        )}
        <Row label="Treasury">
          <AccountLink id={mandate.treasury} network="testnet" />
        </Row>
        <Row label="Mandate">
          <span className="inline-flex flex-wrap items-center justify-end gap-x-2">
            {lane.mandateId} on
            {config.keel && <ContractLink id={config.keel.contractId} network="testnet" />}
          </span>
        </Row>
      </dl>
    </section>
  )
}
