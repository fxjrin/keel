import { describe, expect, it } from 'vitest'
import { deskFixture } from '@/fixtures/desk'
import { groupPools } from './groups'

describe('groupPools', () => {
  it('splits the pools by verdict with the widest gap first', () => {
    const groups = groupPools(deskFixture(new Date()).rows)
    expect(groups.map((group) => [group.id, group.rows.length])).toEqual([
      ['off', 7],
      ['fair', 3],
      ['unchecked', 1],
    ])
    const gaps = groups[0]?.rows.map((row) => Math.abs(row.deviation_bps ?? 0)) ?? []
    expect(gaps).toEqual([...gaps].sort((a, b) => b - a))
    expect(groups[0]?.rows[0]?.coin_domain).toBe('mykobo.co')
  })
})
