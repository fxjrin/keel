import { cn } from '@/lib/utils'
import { CoinAvatar } from './CoinAvatar'

interface PoolPairProps {
  coin: string
  coinIssuer: string | null
  quote: string
  quoteIssuer: string | null
  size?: 'md' | 'lg'
}

/** The two coins of a pool as overlapping marks. */
export function PoolPair({ coin, coinIssuer, quote, quoteIssuer, size = 'md' }: PoolPairProps) {
  const mark = size === 'lg' ? 'size-12' : 'size-9'
  return (
    <span aria-hidden="true" className="flex shrink-0">
      <CoinAvatar code={coin} issuer={coinIssuer} className={cn(mark, 'relative z-10')} />
      <CoinAvatar code={quote} issuer={quoteIssuer} className={cn(mark, '-ml-3')} />
    </span>
  )
}
