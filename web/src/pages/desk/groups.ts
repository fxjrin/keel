import type { DeskRow } from '@/api/types'
import { rowStatus } from '@/lib/desk'

export type GroupId = 'off' | 'fair' | 'unchecked'

export interface PoolGroup {
  id: GroupId
  title: string
  rows: readonly DeskRow[]
}

const gap = (row: DeskRow): number => Math.abs(row.deviation_bps ?? 0)

function groupOf(row: DeskRow): GroupId {
  const kind = rowStatus(row).kind
  if (kind === 'off-peg') return 'off'
  if (kind === 'on-peg') return 'fair'
  return 'unchecked'
}

/** Pools split by verdict, each group with the widest gap first. */
export function groupPools(rows: readonly DeskRow[]): PoolGroup[] {
  const pick = (id: GroupId): DeskRow[] =>
    rows.filter((row) => groupOf(row) === id).sort((a, b) => gap(b) - gap(a))
  return [
    { id: 'off', title: 'Off its rate', rows: pick('off') },
    { id: 'fair', title: 'Fair price', rows: pick('fair') },
    { id: 'unchecked', title: "Can't check", rows: pick('unchecked') },
  ]
}
