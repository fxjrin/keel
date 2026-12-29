import { ArrowDownIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { TokenAmount } from '@/components/TokenAmount'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { unitValueNumber } from '@/lib/peg'
import { SEGMENT_GROUP_CLASS, cn, segmentClass } from '@/lib/utils'
import { type Repair, type RepairPlan, planRepair, repair } from '@/testnet/actions'
import { run, useConsole } from '@/testnet/console'
import { COIN, DEMO_MANDATE_ID, QUOTE } from '@/testnet/setup'
import { ActionButton, ProblemNote } from '../account/ActionButton'
import { Gate, Line } from './ActionCard'
import { tokenText } from './amounts'

/** A buy pays the keeper in the coin and a sale in the quote: the asset the treasury received. */
const rewardText = (side: 'buy' | 'sell', bounty: bigint): string =>
  tokenText(bounty, side === 'buy' ? COIN.code : QUOTE.code)

const repairText = ({ side, receipt }: Repair): string =>
  `You repaired the price from ${unitValueNumber(Number(receipt.s0Bps))} to ` +
  `${unitValueNumber(Number(receipt.s1Bps))} and earned ${rewardText(side, receipt.bounty)}`

const NO_ANSWER = 'Stellar testnet did not answer. This tries again when the price changes.'

/** Plans the keeper trade again whenever the pool price or the paying treasury changes. */
function usePlan(mandateId: number, venueIdx: number): RepairPlan | null {
  const { pools, treasury } = useConsole()
  const [planned, setPlanned] = useState<{ key: string; plan: RepairPlan } | null>(null)
  const spot = pools?.[venueIdx]?.spot
  const key =
    spot === undefined ? null : `${mandateId}:${venueIdx}:${spot}:${treasury?.state.paused}`
  useEffect(() => {
    if (key === null) return
    let current = true
    planRepair(mandateId, venueIdx).then(
      (plan) => current && setPlanned({ key, plan }),
      () => current && setPlanned({ key, plan: { kind: 'blocked', reason: NO_ANSWER } }),
    )
    return () => {
      current = false
    }
  }, [key, mandateId, venueIdx])
  return planned?.key === key ? planned.plan : null
}

function PayFrom({ own, onChange }: { own: boolean; onChange: (own: boolean) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted-foreground">Which treasury pays</p>
      <div
        role="group"
        aria-label="Which treasury pays"
        className={cn(SEGMENT_GROUP_CLASS, 'grid w-full grid-cols-2')}
      >
        {[
          { label: 'Demo', value: false },
          { label: 'Yours', value: true },
        ].map(({ label, value }) => (
          <button
            key={label}
            type="button"
            aria-pressed={own === value}
            onClick={() => onChange(value)}
            className={cn(segmentClass(own === value), 'justify-center')}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}

function PriceBox({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 rounded-xl bg-well px-4 py-3">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn('text-2xl font-semibold tracking-tight', tone)}>{value}</span>
    </div>
  )
}

/** The keeper's side: see what the contract would trade, send the call and take the reward. */
export function RepairForm({ venueIdx, onTrade }: { venueIdx: number; onTrade: () => void }) {
  const { session, treasury, pools } = useConsole()
  const [preferOwn, setPreferOwn] = useState(true)
  const [reward, setReward] = useState<string | null>(null)
  const own = preferOwn && treasury !== null
  const mandateId = own ? treasury.id : DEMO_MANDATE_ID
  const planned = usePlan(mandateId, venueIdx)
  const pool = pools?.[venueIdx]
  const signer = session?.signer
  const at = `repair-${venueIdx}`
  const send = () => {
    if (!signer) return
    setReward(null)
    void run(at, async () => {
      const done = await repair(signer, mandateId, venueIdx)
      setReward(rewardText(done.side, done.receipt.bounty))
      return { text: repairText(done), hash: done.hash }
    })
  }
  return (
    <div className="flex flex-col gap-4">
      {treasury && <PayFrom own={own} onChange={setPreferOwn} />}
      {!planned || !pool ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : planned.kind === 'trade' ? (
        <>
          <div className="relative flex flex-col gap-2">
            <PriceBox
              label="Price now"
              value={unitValueNumber(Number(planned.plan.s0Bps))}
              tone="text-bad-11"
            />
            <ArrowDownIcon
              aria-hidden="true"
              className="absolute top-1/2 left-1/2 size-7 -translate-1/2 rounded-lg border bg-card p-1"
            />
            <PriceBox
              label="After repair"
              value={unitValueNumber(Number(planned.plan.s1Bps))}
              tone="text-good-11"
            />
          </div>
          <dl className="divide-y">
            <Line label={planned.plan.side === 'buy' ? 'Treasury pays' : 'Treasury sells'}>
              <TokenAmount
                raw={planned.plan.amountIn}
                token={planned.plan.side === 'buy' ? QUOTE : COIN}
              />
            </Line>
            <Line label="Treasury gets">
              <TokenAmount
                raw={planned.plan.amountOut - planned.plan.bounty}
                token={planned.plan.side === 'buy' ? COIN : QUOTE}
              />
            </Line>
            <Line label="Your reward">
              <TokenAmount
                raw={planned.plan.bounty}
                token={planned.plan.side === 'buy' ? COIN : QUOTE}
                className="text-good-11"
              />
            </Line>
            <Line label="You pay">Network fee only</Line>
          </dl>
          <Gate action="repair">
            <ActionButton at={at} size="lg" className="w-full" onClick={send}>
              Repair the price
            </ActionButton>
          </Gate>
        </>
      ) : planned.kind === 'blocked' ? (
        <p className="rounded-xl bg-well p-4 text-lg">{planned.reason}</p>
      ) : (
        <>
          <div className="flex flex-col gap-1 rounded-xl bg-well p-4">
            {reward && (
              <p role="status" className="text-lg font-semibold text-good-11">
                Repaired. You earned {reward}.
              </p>
            )}
            <p className={cn(reward ? 'text-muted-foreground' : 'text-lg font-semibold')}>
              This pool is fairly priced, so there is nothing to repair.
            </p>
            {!reward && (
              <p className="text-muted-foreground">
                To see Keel work, move the price with a large trade first.
              </p>
            )}
          </div>
          <Button size="lg" variant="outline" className="w-full" onClick={onTrade}>
            Move the price with a trade
          </Button>
        </>
      )}
      <ProblemNote at={at} />
    </div>
  )
}
