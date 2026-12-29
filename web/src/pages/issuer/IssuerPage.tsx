import { type ReactNode, useId, useState } from 'react'
import { CoinAvatar } from '@/components/CoinAvatar'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { Stats } from '@/components/Stats'
import { TokenAmount } from '@/components/TokenAmount'
import { Button } from '@/components/ui/button'
import { formatBandPercent } from '@/lib/format'
import { TABS, routeHref } from '@/lib/route'
import { LINK_CLASS, SEGMENT_GROUP_CLASS, cn, segmentClass } from '@/lib/utils'
import {
  allowCoin,
  allowQuote,
  changeRules,
  leftToday,
  setPaused,
  signRules,
} from '@/testnet/actions'
import {
  type Entry,
  type Treasury,
  keepMandate,
  run,
  useConsole,
  useFreshConsole,
} from '@/testnet/console'
import { type Rules, keeperCap, maxKeeperShare, rulesProblem, weekendBand } from '@/testnet/rules'
import { COIN, POOL_FEE_BPS, QUOTE, VENUES } from '@/testnet/setup'
import { mandateSentence, units } from '../mandate/sentence'
import { ActionButton, ProblemNote } from '../account/ActionButton'
import { Gate, Line } from '../pools/ActionCard'

const UNIT = 10_000_000n
const BANDS = [50, 100, 200] as const
const SHARES = [500, 1_000, 2_000, 3_000] as const

interface Template {
  name: string
  about: string
  rules: Rules
}

const rulesFrom = (
  daily: bigint,
  trade: bigint,
  bandBps: number,
  keeperShareBps: number,
): Rules => ({
  dailyCapQuote: daily * UNIT,
  maxTradeQuote: trade * UNIT,
  bandBps,
  keeperShareBps,
})

const BALANCED: Template = {
  name: 'Balanced',
  about: 'A tight price on a normal budget',
  rules: rulesFrom(100n, 50n, 50, 2_000),
}
const TEMPLATES: readonly Template[] = [
  {
    name: 'Careful',
    about: 'Small trades, only for clear gaps',
    rules: rulesFrom(50n, 10n, 100, 1_000),
  },
  BALANCED,
  {
    name: 'Active',
    about: 'A tight price and a top reward for keepers',
    rules: rulesFrom(500n, 100n, 50, 3_000),
  },
]
const DEFAULT_ALLOWANCE = 300n * UNIT

const wholeUnits = (text: string): bigint => (/^\d{1,9}$/.test(text) ? BigInt(text) * UNIT : 0n)

const CHOICE_CLASS =
  'rounded-xl border bg-card h-10 font-medium hover:bg-well focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:border-foreground aria-pressed:bg-well'

interface AmountFieldProps {
  label: string
  hint: string
  presets: readonly bigint[]
  value: bigint
  onChange: (value: bigint) => void
}

function AmountField({ label, hint, presets, value, onChange }: AmountFieldProps) {
  const id = useId()
  return (
    <div className="grid gap-2 border-t py-5 md:grid-cols-[minmax(0,1fr)_14rem] md:items-center md:gap-10">
      <div>
        <label htmlFor={id} className="text-lg font-semibold">
          {label}
        </label>
        <p id={`${id}-hint`} className="text-muted-foreground">
          {hint}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex h-12 items-center rounded-xl bg-gray-3 px-4 focus-within:ring-2 focus-within:ring-ring">
          <input
            id={id}
            inputMode="numeric"
            autoComplete="off"
            aria-describedby={`${id}-hint`}
            value={value === 0n ? '' : String(value / UNIT)}
            onChange={(event) => onChange(wholeUnits(event.target.value))}
            className="w-full min-w-0 bg-transparent text-lg font-semibold outline-none"
          />
          <span className="flex shrink-0 items-center gap-1.5 font-semibold">
            <CoinAvatar code={QUOTE.code} issuer={QUOTE.issuer} className="size-5" />
            {QUOTE.code}
          </span>
        </div>
        <div role="group" aria-label="Quick amounts" className="grid grid-cols-3 gap-2">
          {presets.map((preset) => (
            <button
              key={preset.toString()}
              type="button"
              aria-pressed={value === preset * UNIT}
              onClick={() => onChange(preset * UNIT)}
              className={CHOICE_CLASS}
            >
              {preset.toString()}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

interface ChoiceFieldProps {
  label: string
  hint: ReactNode
  options: readonly { value: number; disabled?: boolean }[]
  value: number
  onChange: (value: number) => void
}

function ChoiceField({ label, hint, options, value, onChange }: ChoiceFieldProps) {
  return (
    <div className="flex flex-col gap-3 border-t py-5 md:flex-row md:items-center md:justify-between md:gap-10">
      <div>
        <p className="text-lg font-semibold">{label}</p>
        <p className="text-muted-foreground">{hint}</p>
      </div>
      <div role="group" aria-label={label} className={cn(SEGMENT_GROUP_CLASS, 'shrink-0')}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            className={cn(segmentClass(value === option.value), 'disabled:opacity-35')}
          >
            {formatBandPercent(option.value)}
          </button>
        ))}
      </div>
    </div>
  )
}

const sameRules = (a: Rules, b: Rules): boolean =>
  a.dailyCapQuote === b.dailyCapQuote &&
  a.maxTradeQuote === b.maxTradeQuote &&
  a.bandBps === b.bandBps &&
  a.keeperShareBps === b.keeperShareBps

function Templates({ rules, onChange }: { rules: Rules; onChange: (rules: Rules) => void }) {
  return (
    <div className="flex flex-col gap-3 py-5">
      <p className="text-lg font-semibold">Start from a template</p>
      <div role="group" aria-label="Templates" className="grid gap-2 sm:grid-cols-3">
        {TEMPLATES.map((template) => (
          <button
            key={template.name}
            type="button"
            aria-pressed={sameRules(rules, template.rules)}
            onClick={() => onChange(template.rules)}
            className={cn(CHOICE_CLASS, 'flex h-auto flex-col items-start gap-1 p-4 text-left')}
          >
            <span className="text-lg font-semibold">{template.name}</span>
            <span className="text-sm font-normal text-muted-foreground">{template.about}</span>
            <span className="mt-auto flex items-center gap-1.5 pt-2">
              <CoinAvatar code={QUOTE.code} issuer={QUOTE.issuer} className="size-5" />
              {units(template.rules.dailyCapQuote)} a day
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

function RulesFields({ rules, onChange }: { rules: Rules; onChange: (rules: Rules) => void }) {
  const safest = maxKeeperShare(rules.bandBps, POOL_FEE_BPS)
  const setBand = (bandBps: number): void => {
    const most = maxKeeperShare(bandBps, POOL_FEE_BPS)
    const fitting = SHARES.filter((share) => share <= most)
    const keeperShareBps = fitting.includes(rules.keeperShareBps as (typeof SHARES)[number])
      ? rules.keeperShareBps
      : (fitting.at(-1) ?? 0)
    onChange({ ...rules, bandBps, keeperShareBps })
  }
  return (
    <>
      <Templates rules={rules} onChange={onChange} />
      <AmountField
        label="Daily budget"
        presets={[50n, 100n, 500n]}
        hint="The most Keel may trade in one day."
        value={rules.dailyCapQuote}
        onChange={(dailyCapQuote) => onChange({ ...rules, dailyCapQuote })}
      />
      <AmountField
        label="Largest trade"
        presets={[10n, 50n, 100n]}
        hint="The most one keeper call may trade."
        value={rules.maxTradeQuote}
        onChange={(maxTradeQuote) => onChange({ ...rules, maxTradeQuote })}
      />
      <ChoiceField
        label="Allowed drift"
        hint="Keel steps in beyond this. It doubles on weekends, when currency markets are closed."
        options={BANDS.map((value) => ({ value }))}
        value={rules.bandBps}
        onChange={setBand}
      />
      <ChoiceField
        label="Keeper reward"
        hint="A share of the gain from each trade. Rewards that would pay a keeper to move the price first are off."
        options={SHARES.map((value) => ({ value, disabled: value > safest }))}
        value={rules.keeperShareBps}
        onChange={(keeperShareBps) => onChange({ ...rules, keeperShareBps })}
      />
    </>
  )
}

const spoken = (rules: Rules): string =>
  mandateSentence(
    {
      ...rules,
      weekendBandBps: weekendBand(rules.bandBps),
      keeperCapQuote: keeperCap(rules),
      venues: VENUES,
    },
    COIN.code,
    QUOTE.code,
  )

function InWords({ rules, title }: { rules: Rules; title: string }) {
  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-lg">{spoken(rules)}</p>
    </div>
  )
}

const CARD = 'rounded-2xl border bg-card'

/** The form on the left, what it means and the button on the right. */
function TwoPane({
  label,
  form,
  children,
}: {
  label: string
  form: ReactNode
  children: ReactNode
}) {
  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <section aria-label={label} className={cn(CARD, 'px-5 [&>*:first-child]:border-t-0 md:px-6')}>
        {form}
      </section>
      <section
        aria-label="Review"
        className={cn(CARD, 'flex flex-col gap-5 p-5 lg:sticky lg:top-24')}
      >
        {children}
      </section>
    </div>
  )
}

const STEPS = [`Allow ${QUOTE.code}`, `Allow ${COIN.code}`, 'Sign the rules'] as const

function SetUp() {
  const { session, busy } = useConsole()
  const [rules, setRules] = useState(BALANCED.rules)
  const [allowance, setAllowance] = useState(DEFAULT_ALLOWANCE)
  const [step, setStep] = useState(0)
  const signer = session?.signer
  const problem =
    rulesProblem(rules, POOL_FEE_BPS) ?? (allowance <= 0n ? 'Enter an amount above zero.' : null)
  const sign = () => {
    if (!signer) return
    void run('set-up', async () => {
      const entries: Entry[] = []
      setStep(1)
      entries.push({
        text: `You let Keel use up to ${units(allowance)} ${QUOTE.code}`,
        hash: await allowQuote(signer, allowance),
      })
      setStep(2)
      entries.push({
        text: `You let Keel use the same value in ${COIN.code}`,
        hash: await allowCoin(signer, allowance),
      })
      setStep(3)
      const signed = await signRules(signer, rules)
      keepMandate(signed.id)
      return [...entries, { text: `You signed mandate ${signed.id}`, hash: signed.hash }]
    })
  }
  return (
    <TwoPane
      label="Rules"
      form={
        <>
          <RulesFields rules={rules} onChange={setRules} />
          <AmountField
            label="Total permission"
            presets={[100n, 300n, 1_000n]}
            hint="The most Keel may ever draw. It ends by itself after 90 days."
            value={allowance}
            onChange={setAllowance}
          />
        </>
      }
    >
      <InWords rules={rules} title="What you sign, in words" />
      <dl className="divide-y border-y">
        <Line label="Your money">Stays in your account</Line>
        <Line label="Signatures">
          {QUOTE.code}, {COIN.code}, rules
        </Line>
        <Line label="Stop at any time">Pause or withdraw</Line>
      </dl>
      {problem && <p className="font-medium text-bad-11">{problem}</p>}
      <Gate action="sign">
        <ActionButton
          at="set-up"
          size="lg"
          className="w-full"
          disabled={problem !== null}
          onClick={sign}
        >
          {busy === 'set-up' ? `${STEPS[step - 1] ?? STEPS[0]}, ${step} of 3` : 'Sign and start'}
        </ActionButton>
      </Gate>
      <ProblemNote at="set-up" />
    </TwoPane>
  )
}

const rulesOf = ({ mandate: { terms, bandBps } }: Treasury): Rules => ({
  dailyCapQuote: terms.dailyCapQuote,
  maxTradeQuote: terms.maxTradeQuote,
  bandBps,
  keeperShareBps: Number(terms.keeperShareBps),
})

function ChangeRules({ id, start, onDone }: { id: number; start: Rules; onDone: () => void }) {
  const signer = useConsole().session?.signer
  const [draft, setDraft] = useState(start)
  const problem = rulesProblem(draft, POOL_FEE_BPS)
  const sign = () => {
    if (!signer) return
    void run('change', async () => {
      const hash = await changeRules(signer, id, draft)
      onDone()
      return { text: `You changed mandate ${id}`, hash }
    })
  }
  return (
    <TwoPane label="Rules" form={<RulesFields rules={draft} onChange={setDraft} />}>
      <InWords rules={draft} title="What you sign, in words" />
      {problem && <p className="font-medium text-bad-11">{problem}</p>}
      <div className="flex flex-col gap-2">
        <ActionButton
          at="change"
          size="lg"
          className="w-full"
          disabled={problem !== null}
          onClick={sign}
        >
          Sign the new rules
        </ActionButton>
        <Button variant="ghost" size="lg" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <ProblemNote at="change" />
    </TwoPane>
  )
}

function Controls({ treasury }: { treasury: Treasury }) {
  const signer = useConsole().session?.signer
  if (!signer) return null
  const { id, state, drawable } = treasury
  const allowed = drawable.quote > 0n || drawable.coin > 0n
  const togglePause = () =>
    void run('pause', async () => ({
      text: state.paused ? `You resumed mandate ${id}` : `You paused mandate ${id}`,
      hash: await setPaused(signer, id, !state.paused),
    }))
  const revoke = () =>
    void run('revoke', async () => [
      { text: `You took back the ${QUOTE.code} permission`, hash: await allowQuote(signer, 0n) },
      { text: `You took back the ${COIN.code} permission`, hash: await allowCoin(signer, 0n) },
    ])
  const allowAgain = () =>
    void run('allow', async () => [
      {
        text: `You let Keel use ${QUOTE.code} again`,
        hash: await allowQuote(signer, DEFAULT_ALLOWANCE),
      },
      {
        text: `You let Keel use ${COIN.code} again`,
        hash: await allowCoin(signer, DEFAULT_ALLOWANCE),
      },
    ])
  return (
    <div className="flex flex-col gap-2">
      <ActionButton at="pause" size="lg" variant="outline" className="w-full" onClick={togglePause}>
        {state.paused ? 'Resume' : 'Pause'}
      </ActionButton>
      {allowed ? (
        <ActionButton at="revoke" size="lg" variant="outline" className="w-full" onClick={revoke}>
          Take back permission
        </ActionButton>
      ) : (
        <ActionButton at="allow" size="lg" className="w-full" onClick={allowAgain}>
          Allow {units(DEFAULT_ALLOWANCE)} {QUOTE.code} again
        </ActionButton>
      )}
      {['pause', 'revoke', 'allow'].map((at) => (
        <ProblemNote key={at} at={at} />
      ))}
    </div>
  )
}

function Manage({ treasury }: { treasury: Treasury }) {
  const [changing, setChanging] = useState(false)
  const { id, mandate, state, drawable } = treasury
  if (changing) {
    return <ChangeRules id={id} start={rulesOf(treasury)} onDone={() => setChanging(false)} />
  }
  const allowed = drawable.quote > 0n || drawable.coin > 0n
  const status = state.paused ? 'Paused' : allowed ? 'Active' : 'No permission'
  return (
    <div className="flex flex-col gap-6">
      <Stats
        label="Your treasury"
        items={[
          {
            label: `Mandate ${id}`,
            value: status,
            tone: status === 'Active' ? 'good' : 'bad',
          },
          {
            label: 'Budget left today',
            value: <TokenAmount raw={leftToday(treasury)} token={QUOTE} />,
            sub: `of ${units(mandate.terms.dailyCapQuote)} ${QUOTE.code}`,
          },
          {
            label: 'Can still buy with',
            value: <TokenAmount raw={drawable.quote} token={QUOTE} />,
            sub: 'when the coin is too cheap',
          },
          {
            label: 'Can still sell',
            value: <TokenAmount raw={drawable.coin} token={COIN} />,
            sub: 'when the coin is too pricey',
          },
        ]}
      />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <section
          aria-label="Your rules"
          className={cn(CARD, 'flex flex-col items-start gap-5 p-5 md:p-6')}
        >
          <InWords rules={rulesOf(treasury)} title="The rules you signed" />
          <Button variant="outline" size="lg" onClick={() => setChanging(true)}>
            Change the rules
          </Button>
          <p className="text-muted-foreground">
            To see them at work, open{' '}
            <a href={routeHref('pools')} className={LINK_CLASS}>
              a {COIN.code} pool
            </a>{' '}
            and repair it from your own treasury.
          </p>
        </section>
        <section aria-label="Stop Keel" className={cn(CARD, 'flex flex-col gap-4 p-5')}>
          <div>
            <h2 className="text-lg font-semibold">Stop Keel</h2>
            <p className="text-muted-foreground">Both take effect in the next ledger.</p>
          </div>
          <Controls treasury={treasury} />
        </section>
      </div>
    </div>
  )
}

/** The issuer's side: sign the rules once, then watch, change, pause or withdraw them. */
export function IssuerPage() {
  const { treasury } = useFreshConsole()
  return (
    <>
      <PageHeader
        title="For issuers"
        subtitle="Decide what Keel may do with your treasury. The money stays in your account, and you can stop at any time."
        meta={<PageTabs label="Issuers" tabs={TABS.issuers} current="issuer" />}
      />
      {treasury ? <Manage treasury={treasury} /> : <SetUp />}
    </>
  )
}
