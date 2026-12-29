import aquarius from '@/assets/protocols/aquarius.png'
import reflector from '@/assets/protocols/reflector.png'
import soroswap from '@/assets/protocols/soroswap.png'
import { cn } from '@/lib/utils'

const LOGOS = { aquarius, reflector, soroswap } as const

export type Protocol = keyof typeof LOGOS

/** The exchange behind a pool; the kinds of Aquarius pools share one mark. */
export const protocolOf = (venueKind: string): Protocol =>
  venueKind.startsWith('soroswap') ? 'soroswap' : 'aquarius'

/** The logo of a Stellar protocol, always next to its name. */
export function ProtocolMark({ protocol, className }: { protocol: Protocol; className?: string }) {
  return (
    <img
      src={LOGOS[protocol]}
      alt=""
      width={20}
      height={20}
      className={cn('size-5 shrink-0 rounded-md', className)}
    />
  )
}
