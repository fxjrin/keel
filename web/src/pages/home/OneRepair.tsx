import type { ReactNode } from 'react'
import { TxLink } from '@/components/ExplorerLink'
import { unitValueNumber } from '@/lib/peg'
import { cn } from '@/lib/utils'
import type { RecordedFix } from '@/testnet/config'
import { issuerGain } from '@/testnet/lane'
import { tokenText } from '../pools/amounts'

interface MomentProps {
  title: string
  price: string
  tone: 'good' | 'bad'
  children: ReactNode
}

function Moment({ title, price, tone, children }: MomentProps) {
  return (
    <li className="flex flex-col gap-2 border-t-2 border-foreground pt-4">
      <h3 className="text-lg font-semibold">{title}</h3>
      <p
        className={cn(
          'text-5xl font-semibold tracking-tight tabular-nums md:text-6xl',
          tone === 'good' ? 'text-good-11' : 'text-bad-11',
        )}
      >
        {price}
      </p>
      <p className="text-lg text-muted-foreground">{children}</p>
    </li>
  )
}

interface OneRepairProps {
  fix: RecordedFix
  coin: string
  quote: string
  currency: string
}

/** One keeper trade that really ran on testnet, as a before and an after. */
export function OneRepair({ fix, coin, quote, currency }: OneRepairProps) {
  return (
    <ol className="grid gap-10 md:grid-cols-2 md:gap-16">
      <Moment
        title="A big sale pushes the price down"
        price={unitValueNumber(fix.beforeBps)}
        tone="bad"
      >
        One {coin} promises 1 {currency}. After the sale the pool pays less than that.
      </Moment>
      <Moment title="One keeper call later" price={unitValueNumber(fix.afterBps)} tone="good">
        The treasury bought {tokenText(fix.amountOut, coin)} for {tokenText(fix.amountIn, quote)}.
        At the real rate that is {tokenText(issuerGain(fix), quote)} more than it paid, after the
        keeper's {tokenText(fix.bounty, coin)} reward. <TxLink hash={fix.tx} network="testnet" />
      </Moment>
    </ol>
  )
}
