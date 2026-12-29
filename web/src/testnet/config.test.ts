import { describe, expect, it } from 'vitest'
import deployments from '../../../deployments/testnet.json'
import { parseDeployments } from './config'
import { issuerGain } from './lane'

describe('parseDeployments', () => {
  it('reads the lanes and the pool token order from the setup file', () => {
    const config = parseDeployments(deployments)
    expect(config?.lanes.b.coin.code).toBe('tBRL')
    expect(config?.lanes.a.coin.code).toBe('EURC')
    expect(config?.lanes.b.fxSymbol).toBe('BRL')
  })

  it('reads the first recorded fix and the refused calls', () => {
    const config = parseDeployments(deployments)
    expect(config?.firstFix).toMatchObject({ side: 'buy', beforeBps: -195, afterBps: -63 })
    expect(config?.firstFix && issuerGain(config.firstFix)).toBe(1_069_020n)
    expect(config?.refusals.map((r) => r.error)).toEqual([
      'WrongSide',
      'Overshoot',
      'ExecutionOutsideBand',
      'StaleOracle',
    ])
  })

  it('reports a missing contract as not deployed rather than failing', () => {
    const withoutKeel = Object.fromEntries(
      Object.entries(deployments).filter(([key]) => key !== 'keel'),
    )
    const config = parseDeployments(withoutKeel)
    expect(config).not.toBeNull()
    expect(config?.keel).toBeNull()
    expect(config?.lanes.a.mandateId).toBeNull()
    expect(config?.lanes.b.venues).toEqual([])
  })

  it('rejects a file without the fields the pages need', () => {
    expect(parseDeployments({ rpcUrl: 'x' })).toBeNull()
  })
})
