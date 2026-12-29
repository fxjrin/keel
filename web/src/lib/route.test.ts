import { describe, expect, it } from 'vitest'
import { NAV, ROUTES, TABS, parseHash, routeHref } from './route'

describe('parseHash', () => {
  it('reads the page and an optional second segment', () => {
    expect(parseHash('#/replay/aqua-ngnc-usdc')).toMatchObject({
      id: 'replay',
      param: 'aqua-ngnc-usdc',
    })
    expect(parseHash('#/pools/tbrl-aquarius')).toMatchObject({
      id: 'pools',
      network: 'testnet',
      param: 'tbrl-aquarius',
    })
    expect(parseHash('#/market')).toMatchObject({ id: 'market', network: 'mainnet' })
  })

  it('falls back to the explainer for unknown or empty hashes', () => {
    expect(parseHash('')).toMatchObject({ id: 'home', network: null, param: null })
    expect(parseHash('#/nope/x')).toMatchObject({ id: 'home', param: null })
  })

  it('round-trips a param through routeHref', () => {
    expect(parseHash(routeHref('replay', 'a b')).param).toBe('a b')
    expect(routeHref('home')).toBe('#/')
  })
})

describe('NAV', () => {
  it('reaches every route exactly once', () => {
    const matched = NAV.flatMap((item) => item.matches)
    expect([...matched].sort()).toEqual(ROUTES.map((r) => r.id).sort())
  })
})

describe('TABS', () => {
  it('lists the same pages as the menu entry they belong to', () => {
    const groups = Object.values(TABS).map((tabs) => tabs.map((tab) => tab.target).sort())
    const grouped = NAV.filter((item) => item.matches.length > 1).map((n) => [...n.matches].sort())
    expect(groups).toEqual(grouped)
  })
})
