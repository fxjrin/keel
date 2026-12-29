import type { ReplayRow } from '@/api/types'
import { CoinAvatar } from '@/components/CoinAvatar'
import { coinOfLabel } from '@/lib/replay'

const CIRCLE_EURC = 'GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2'

/** Replay rows carry no issuer, but their labels name every EURC that is not Circle's. */
export function ReplayCoin({ row, className = '' }: { row: ReplayRow; className?: string }) {
  const issuer = coinOfLabel(row.label, row.coin) === 'EURC' ? CIRCLE_EURC : null
  return <CoinAvatar code={row.coin} issuer={issuer} className={className} />
}
