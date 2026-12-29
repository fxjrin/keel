import type { VenueModel } from '@keel/core'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { CoinAvatar } from '@/components/CoinAvatar'
import { Skeleton } from '@/components/ui/skeleton'
import { formatPercent } from '@/lib/format'
import { isOnPeg, unitValueNumber } from '@/lib/peg'
import { SEGMENT_GROUP_CLASS, cn, segmentClass } from '@/lib/utils'
import { readModel, tradeOnPool } from '@/testnet/actions'
import { run, useConsole } from '@/testnet/console'
import { type PoolQuote, quoteTrade, sizeToMove } from '@/testnet/quote'
import { COIN, QUOTE } from '@/testnet/setup'
import { ActionButton, ProblemNote } from '../account/ActionButton'
import { Gate, Line } from './ActionCard'
import { parseAmount, plainAmount, tokenText } from './amounts'

/** Distances from the real rate a visitor can jump to; all but the first need a repair. */
const MOVES = [50, 150, 250] as const
const DEFAULT_MOVE = 250

type Side = PoolQuote['side']
type Size = { kind: 'move'; bps: number } | { kind: 'typed'; text: string }

function useModel(venueIdx: number): VenueModel | null {
  const pool = useConsole().pools?.[venueIdx]
  const [model, setModel] = useState<VenueModel | null>(null)
  const known = pool !== undefined
  useEffect(() => {
    if (!pool || model) return
    void readModel(pool).then(setModel, () => setModel(null))
    // The model depends on the pool's fee, which never changes; only its arrival matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [known])
  return model
}

function Token({ token }: { token: { code: string; issuer: string } }) {
  return (
    <span className="flex shrink-0 items-center gap-2 text-lg font-semibold">
      <CoinAvatar code={token.code} issuer={token.issuer} className="size-7" />
      {token.code}
    </span>
  )
}

function Box({
  label,
  side,
  children,
}: {
  label: ReactNode
  side: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-well px-4 py-3 focus-within:ring-2 focus-within:ring-ring">
      <div className="flex justify-between gap-3 text-sm text-muted-foreground">{label}</div>
      <div className="flex items-center justify-between gap-3">
        {children}
        {side}
      </div>
    </div>
  )
}

/** An ordinary trade on the pool, with what it pays out and where it leaves the price. */
export function TradeForm({ venueIdx, venueName }: { venueIdx: number; venueName: string }) {
  const id = useId()
  const { session, pools, balances } = useConsole()
  const [side, setSide] = useState<Side>('buy')
  const [size, setSize] = useState<Size>({ kind: 'move', bps: DEFAULT_MOVE })
  const model = useModel(venueIdx)
  const pool = pools?.[venueIdx]
  if (!pool || !model) return <Skeleton className="h-80 w-full rounded-xl" />
  const [paid, got] = side === 'buy' ? [QUOTE, COIN] : [COIN, QUOTE]
  const held = balances && (side === 'buy' ? balances.quote : balances.coin)
  const wanted =
    size.kind === 'move' ? sizeToMove(model, pool, side, size.bps) : (parseAmount(size.text) ?? 0n)
  // A preset uses what the account has; a typed amount stays as typed.
  const amount = size.kind === 'move' && held && held < wanted ? held : wanted
  const quote = quoteTrade(model, pool, side, amount)
  const short = held !== null && amount > held
  const fair = isOnPeg(quote.afterBps, Number(pool.bandBps))
  const signer = session?.signer
  const at = `trade-${venueIdx}`
  const send = () => {
    if (!signer) return
    void run(at, async () => {
      const done = await tradeOnPool(signer, venueIdx, side, amount)
      setSize({ kind: 'move', bps: DEFAULT_MOVE })
      const paidText = tokenText(done.amountIn, paid.code)
      const gotText = tokenText(done.amountOut, got.code)
      return { text: `You traded ${paidText} for ${gotText}`, hash: done.hash }
    })
  }
  return (
    <div className="flex flex-col gap-4">
      <div
        role="group"
        aria-label="Side"
        className={cn(SEGMENT_GROUP_CLASS, 'grid w-full grid-cols-2')}
      >
        {(['buy', 'sell'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={side === value}
            onClick={() => {
              setSide(value)
              setSize({ kind: 'move', bps: DEFAULT_MOVE })
            }}
            className={cn(segmentClass(side === value), 'justify-center')}
          >
            {value === 'buy' ? 'Buy' : 'Sell'} {COIN.code}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <Box
          label={
            <>
              <label htmlFor={id}>You pay</label>
              {held !== null && <span>Balance {tokenText(held, '').trim()}</span>}
            </>
          }
          side={<Token token={paid} />}
        >
          <input
            id={id}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={size.kind === 'typed' ? size.text : amount > 0n ? plainAmount(amount) : ''}
            onChange={(event) => setSize({ kind: 'typed', text: event.target.value })}
            className="w-full min-w-0 bg-transparent text-2xl font-semibold outline-none"
          />
        </Box>
        <Box label="You get" side={<Token token={got} />}>
          <output className="truncate text-2xl font-semibold">
            {plainAmount(quote.amountOut)}
          </output>
        </Box>
      </div>
      <div role="group" aria-label="Move the price to" className="grid grid-cols-3 gap-2">
        {MOVES.map((bps) => (
          <button
            key={bps}
            type="button"
            aria-pressed={size.kind === 'move' && size.bps === bps}
            disabled={sizeToMove(model, pool, side, bps) === 0n}
            onClick={() => setSize({ kind: 'move', bps })}
            className="h-10 rounded-xl border bg-card font-medium hover:bg-well focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-35 aria-pressed:border-foreground"
          >
            {formatPercent(bps)} off
          </button>
        ))}
      </div>
      <dl className="divide-y">
        <Line label="Price after">
          <span className={fair ? 'text-good-11' : 'text-bad-11'}>
            {unitValueNumber(quote.afterBps)}
          </span>
        </Line>
        <Line label="Then">{fair ? 'Keel waits' : 'Any keeper may repair it'}</Line>
      </dl>
      <Gate action="trade">
        <ActionButton
          at={at}
          size="lg"
          className="w-full"
          disabled={amount <= 0n || short}
          onClick={send}
        >
          {short ? `Not enough ${paid.code}` : `Trade on ${venueName}`}
        </ActionButton>
      </Gate>
      {short && side === 'sell' && (
        <p className="text-muted-foreground">Buy {COIN.code} first, then you can sell it.</p>
      )}
      <ProblemNote at={at} />
    </div>
  )
}
