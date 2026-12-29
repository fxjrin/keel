import { nativeToScVal } from '@stellar/stellar-sdk'
import { describe, expect, it } from 'vitest'
import { addr, i128, sym, u32 } from './scval.js'
import {
  type FixClaim,
  type RefusalClaim,
  fixProblems,
  parseCall,
  refusalProblems,
  toStroops,
} from './horizon-proof.js'

const KEEL = 'CCWGRVOAEYGWA6HBGSLHVNZY4WIYZ2GIBHFJG7Q4UHOPLT2OLTFIXU5A'
const POOL = 'CDQXWUG2J44RHJIUVOLEFRCNMGVUA2HTLHJIDHVBFLXWPJ4K3WPID6GN'
const TREASURY = 'GAKYM4OTHE2H6CEYSTPTWGAAAFFGLVRADBR6QYU4UM5IGLGTXRHT5O4A'
const KEEPER = 'GDU4LTQOV6KZWOOTUDHV6PIRM5T7QZ6W2QDXGRGCYVKN4JVC6BOBGQJN'

const FIX: FixClaim = {
  keel: KEEL,
  treasury: TREASURY,
  pool: POOL,
  paysPoolDirectly: false,
  keeper: KEEPER,
  mandateId: 1,
  venueIdx: 0,
  amountIn: 132291000n,
  amountOut: 757747392n,
  bounty: 1515491n,
}

const REFUSAL: RefusalClaim = { ...FIX, side: 0 }

function reply(successful: boolean, transfers: readonly [string, string, string][]) {
  const params = [
    addr(KEEL),
    sym('rebalance'),
    addr(KEEPER),
    u32(1),
    u32(0),
    u32(0),
    i128(132291000n),
    i128(1n),
  ]
  return {
    _embedded: {
      records: [
        {
          transaction_successful: successful,
          parameters: params.map((p) => ({ value: p.toXDR('base64') })),
          asset_balance_changes: transfers.map(([from, to, amount]) => ({ from, to, amount })),
        },
      ],
    },
  }
}

const PAID: readonly [string, string, string][] = [
  [TREASURY, KEEL, '13.2291000'],
  [KEEL, POOL, '13.2291000'],
  [POOL, KEEL, '75.7747392'],
  [KEEL, KEEPER, '0.1515491'],
  [KEEL, TREASURY, '75.6231901'],
]

describe('a recorded fix', () => {
  it('matches when every transfer agrees with the receipt', () => {
    expect(fixProblems(parseCall(reply(true, PAID)), FIX)).toEqual([])
  })

  it('accepts an input that went from the treasury straight into the pool', () => {
    const direct = parseCall(reply(true, [[TREASURY, POOL, '13.2291000'], ...PAID.slice(2)]))
    expect(fixProblems(direct, { ...FIX, paysPoolDirectly: true })).toEqual([])
    expect(fixProblems(direct, FIX)).not.toEqual([])
  })

  it('reports a keeper that was paid more than the receipt says', () => {
    const call = parseCall(
      reply(
        true,
        PAID.map((t) => (t[1] === KEEPER ? [t[0], t[1], '0.2515491'] : t)),
      ),
    )
    expect(fixProblems(call, FIX)).toEqual([
      'the transfer Keel to keeper is 2515491, expected 1515491',
    ])
  })

  it('tells both payments apart when the treasury is its own keeper', () => {
    const own = PAID.map(
      ([from, to, amount]) => [from, to === KEEPER ? TREASURY : to, amount] as const,
    )
    const claim = { ...FIX, keeper: TREASURY }
    const call = { ...parseCall(reply(true, PAID)), args: [TREASURY, 1, 0, 0, FIX.amountIn, 1n] }
    const transfers = own.map(([from, to, amount]) => ({ from, to, amount: toStroops(amount) }))
    expect(fixProblems({ ...call, transfers }, claim)).toEqual([])
    const short = transfers.map((t, i) => (i === 3 ? { ...t, amount: 1n } : t))
    expect(fixProblems({ ...call, transfers: short }, claim)).toHaveLength(1)
  })

  it('reports a failed transaction and a different pool', () => {
    const problems = fixProblems(parseCall(reply(false, PAID)), { ...FIX, pool: TREASURY })
    expect(problems).toContain('success is false, expected true')
    expect(problems.some((p) => p.startsWith('the transfer Keel to pool'))).toBe(true)
  })
})

describe('a recorded refusal', () => {
  it('matches when the call failed and moved nothing', () => {
    expect(refusalProblems(parseCall(reply(false, [])), REFUSAL)).toEqual([])
  })

  it('reports a call that went through', () => {
    expect(refusalProblems(parseCall(reply(true, PAID)), REFUSAL)).toEqual([
      'success is true, expected false',
      'number of transfers is 5, expected 0',
    ])
  })
})

describe('Horizon replies', () => {
  it('reads seven-decimal amounts exactly', () => {
    expect(toStroops('900719925474.0993001')).toBe(9007199254740993001n)
    expect(() => toStroops('1.5')).toThrow('unexpected amount')
  })

  it('refuses an operation that is not a contract call', () => {
    const value = nativeToScVal('x').toXDR('base64')
    expect(() => parseCall({ _embedded: { records: [{ parameters: [{ value }] }] } })).toThrow(
      'not a contract call',
    )
  })
})
