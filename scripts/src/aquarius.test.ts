import { describe, expect, it } from 'vitest'
import { sortTokens } from './aquarius.js'
import { SAC } from './testnet.js'

const AQUA_SAC = 'CDNVQW44C3HALYNVQ4SOBXY5EWYTGVYXX6JPESOLQDABJI5FC5LTRRUE'

describe('sortTokens', () => {
  it('matches the order the testnet router accepts', () => {
    expect(sortTokens(SAC.eurc, SAC.usdc)).toEqual([SAC.usdc, SAC.eurc])
    expect(sortTokens(AQUA_SAC, SAC.xlm)).toEqual([SAC.xlm, AQUA_SAC])
    expect(sortTokens(SAC.usdc, SAC.xlm)).toEqual([SAC.usdc, SAC.xlm])
  })
})
