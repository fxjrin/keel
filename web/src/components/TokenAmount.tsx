import { cn } from '@/lib/utils'
import { tokenText } from '@/pages/pools/amounts'
import { CoinAvatar } from './CoinAvatar'

export interface TokenRef {
  code: string
  issuer: string | null
}

interface TokenAmountProps {
  raw: bigint
  token: TokenRef
  /** Shown before the figure, such as a plus for a gain. */
  sign?: string
  /** Leaves the code to the mark, where a column has little room. */
  bare?: boolean
  className?: string
}

/** An amount with the mark of its coin; the mark scales with the text around it. */
export function TokenAmount({ raw, token, sign = '', bare = false, className }: TokenAmountProps) {
  return (
    <span className={cn('inline-flex items-baseline gap-[0.35em]', className)}>
      <CoinAvatar code={token.code} issuer={token.issuer} className="size-[1.1em] self-center" />
      <span>
        {sign}
        {tokenText(raw, '').trim()}
        <span className={cn(bare && 'sr-only')}> {token.code}</span>
      </span>
    </span>
  )
}
