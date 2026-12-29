import type { ReactNode } from 'react'
import { deskApi } from '@/api'
import { useDesk } from '@/api/hooks'
import { buttonVariants } from '@/components/ui/button'
import { currencyOfCoin } from '@/lib/peg'
import { routeHref } from '@/lib/route'
import { testnet } from '@/testnet/config'
import { CheatDesk } from './CheatDesk'
import { MainnetNow } from './MainnetNow'
import { MainnetRepairs } from './MainnetRepairs'
import { OneRepair } from './OneRepair'
import { Story } from './Story'

const COMMANDS = [
  { command: 'pnpm demo', does: 'opens this site with live mainnet prices' },
  { command: 'pnpm keeper --once', does: 'runs a keeper on testnet with a fresh account' },
  {
    command: 'pnpm verify',
    does: 'checks the repairs, the refusals and the replay against the ledger and the recorded events',
  },
] as const

const PEOPLE = [
  {
    who: 'A small stablecoin issuer',
    gets: 'signs its limits once and keeps its coins listed at the real rate, without hiring a market maker or handing over its funds.',
  },
  {
    who: 'A keeper',
    gets: 'can be anyone. Each accepted trade pays a share of the gain, up to a cap the issuer set.',
  },
  {
    who: 'A person paid in that coin',
    gets: 'swaps it for what it promises instead of losing a few percent in the pool.',
  },
] as const

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-8">
      <h2 className="max-w-3xl text-3xl font-semibold tracking-tight text-balance md:text-4xl">
        {title}
      </h2>
      {children}
    </section>
  )
}

export function HomePage() {
  const { state } = useDesk(deskApi)
  const lane = testnet?.lanes.b
  const fix = testnet?.firstFix
  const refusals = testnet?.refusals ?? []
  return (
    <div className="flex flex-col gap-20 md:gap-32">
      <Story />
      {lane && fix && (
        <Section title="One repair that really happened on testnet">
          <OneRepair
            fix={fix}
            coin={lane.coin.code}
            quote={lane.quote.code}
            currency={currencyOfCoin(lane.coin.code) ?? lane.coin.code}
          />
          <div className="flex flex-wrap gap-3">
            <a
              href={routeHref('pools', 'tbrl-aquarius')}
              className={buttonVariants({ size: 'lg' })}
            >
              Make a repair yourself
            </a>
          </div>
        </Section>
      )}
      <Section title="Then the same contract repaired the real naira pools">
        <MainnetRepairs />
      </Section>
      {refusals.length > 0 && (
        <div className="-mx-4 bg-foreground px-4 py-14 text-background md:mx-[calc(50%-50vw)] md:px-[calc(50vw-50%)] md:py-24">
          <Section title="Anyone can call it, so we tried to cheat it">
            <CheatDesk refusals={refusals} />
          </Section>
        </div>
      )}
      <Section title="Local-currency coins on Stellar mainnet, right now">
        <MainnetNow state={state} />
      </Section>
      <Section title="Who gains from an honest price">
        <dl className="flex flex-col">
          {PEOPLE.map(({ who, gets }) => (
            <div
              key={who}
              className="grid gap-1 border-t py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:gap-10"
            >
              <dt className="text-xl font-semibold">{who}</dt>
              <dd className="text-lg text-muted-foreground md:text-xl">{gets}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title="Check it yourself">
        <dl className="flex flex-col">
          {COMMANDS.map(({ command, does }) => (
            <div
              key={command}
              className="grid gap-1 border-t py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:gap-10"
            >
              <dt className="font-mono text-lg">{command}</dt>
              <dd className="text-lg text-muted-foreground">{does}</dd>
            </div>
          ))}
        </dl>
        <p className="max-w-3xl text-lg text-muted-foreground">
          Keel has had no external audit. The app runs on testnet, where tBRL is our own test coin.
          On mainnet it holds one small mandate, paid with our own money. The mainnet pools that
          drift most are small, so Keel keeps their price honest but does not add liquidity.
        </p>
      </Section>
    </div>
  )
}
