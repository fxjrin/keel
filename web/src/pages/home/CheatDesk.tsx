import { useState } from 'react'
import { TxLink } from '@/components/ExplorerLink'
import { cn } from '@/lib/utils'
import type { Refusal } from '@/testnet/config'

const TRICKS: Readonly<Record<string, { title: string; detail: string; reason: string }>> = {
  WrongSide: {
    title: 'Trade the wrong way',
    detail: 'Dump more of the coin while it is already too cheap.',
    reason: 'A trade must move the pool toward the real rate, never away from it.',
  },
  Overshoot: {
    title: 'Push past the real rate',
    detail: 'Buy so much that the coin ends up too expensive.',
    reason: 'The contract works out the price after the trade and stops it at fair.',
  },
  ExecutionOutsideBand: {
    title: 'Overpay on purpose',
    detail: "Spend the issuer's money at a bad average price.",
    reason: 'The average price paid must stay inside the range the issuer signed.',
  },
  StaleOracle: {
    title: 'Use an old exchange rate',
    detail: 'Trade on a rate that is no longer true.',
    reason: 'The Reflector rate must be younger than the limit in the mandate.',
  },
}

/** Four rule-breaking calls that were really sent to the contract, and what it answered. */
export function CheatDesk({ refusals }: { refusals: readonly Refusal[] }) {
  const [picked, setPicked] = useState(refusals[0]?.error ?? null)
  const refusal = refusals.find((item) => item.error === picked)
  if (!refusal) return null
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-16">
      <ul className="flex flex-col">
        {refusals.map((item) => {
          const current = item.error === picked
          return (
            <li key={item.tx} className="border-b border-background/25 first:border-t">
              <button
                type="button"
                aria-pressed={current}
                onClick={() => setPicked(item.error)}
                className={cn(
                  'flex w-full flex-col gap-0.5 py-4 text-left opacity-60 transition-opacity hover:opacity-100 focus-visible:ring-2 focus-visible:ring-background focus-visible:outline-none',
                  current && 'opacity-100',
                )}
              >
                <span className="text-xl font-semibold">
                  {TRICKS[item.error]?.title ?? item.error}
                </span>
                <span className="text-base">{TRICKS[item.error]?.detail}</span>
              </button>
            </li>
          )
        })}
      </ul>
      <div aria-live="polite" className="flex flex-col justify-center gap-4">
        <p className="text-lg opacity-70">The contract answered</p>
        <p className="text-3xl font-semibold tracking-tight break-words md:text-5xl">
          {refusal.error}
        </p>
        <p className="max-w-xl text-lg md:text-xl">{TRICKS[refusal.error]?.reason}</p>
        <p className="text-base">
          <span className="opacity-70">Failed on testnet, no money moved: </span>
          <TxLink hash={refusal.tx} network="testnet" />
        </p>
      </div>
    </div>
  )
}
