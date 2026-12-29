import { BR, EU, GB, NG, US } from 'country-flag-icons/react/1x1'
import { cn } from '@/lib/utils'

// The flag of the currency a coin follows, whoever issues it.
const FLAG_BY_COIN = {
  NGNC: NG,
  EURC: EU,
  GBPC: GB,
  tBRL: BR,
  USDC: US,
} as const

const isFlagged = (coin: string): coin is keyof typeof FLAG_BY_COIN => coin in FLAG_BY_COIN

export function CoinFlag({ coin, className }: { coin: string; className?: string }) {
  const frame = cn(
    'grid size-10 shrink-0 place-items-center overflow-hidden rounded-full border-2 border-border',
    className,
  )
  if (!isFlagged(coin)) {
    return (
      <span
        aria-hidden="true"
        className={cn(frame, 'bg-gray-3 text-base font-semibold text-gray-11')}
      >
        {coin.charAt(0).toUpperCase()}
      </span>
    )
  }
  const Flag = FLAG_BY_COIN[coin]
  return (
    <span aria-hidden="true" className={frame}>
      <Flag className="size-full" />
    </span>
  )
}
