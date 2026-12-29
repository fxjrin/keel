import { useSyncExternalStore } from 'react'

export type RouteId = 'home' | 'pools' | 'market' | 'issuer' | 'rules' | 'replay'

export interface RouteInfo {
  id: RouteId
  /** Null for pages that read no network, such as the explainer. */
  network: 'mainnet' | 'testnet' | null
}

export interface CurrentRoute extends RouteInfo {
  /** Second hash segment, such as the venue in #/replay/aqua-ngnc-usdc. */
  param: string | null
}

export interface NavItem {
  label: string
  target: RouteId
  /** Routes that light up this item. */
  matches: readonly RouteId[]
}

const HOME: RouteInfo = { id: 'home', network: null }

export const ROUTES: readonly RouteInfo[] = [
  HOME,
  { id: 'pools', network: 'testnet' },
  { id: 'market', network: 'mainnet' },
  { id: 'issuer', network: 'testnet' },
  { id: 'rules', network: 'testnet' },
  { id: 'replay', network: 'mainnet' },
]

export const NAV: readonly NavItem[] = [
  { label: 'Overview', target: 'home', matches: ['home'] },
  { label: 'Pools', target: 'pools', matches: ['pools', 'market'] },
  { label: 'For issuers', target: 'issuer', matches: ['issuer', 'rules'] },
  { label: 'Replay', target: 'replay', matches: ['replay'] },
]

export interface Tab {
  label: string
  target: RouteId
}

/** The pages behind one menu entry, shown as a switch at the top of each. */
export const TABS = {
  pools: [
    { label: 'Testnet', target: 'pools' },
    { label: 'Mainnet', target: 'market' },
  ],
  issuers: [
    { label: 'Your coin', target: 'issuer' },
    { label: 'Signed rules', target: 'rules' },
  ],
} as const satisfies Record<string, readonly Tab[]>

export function routeHref(id: RouteId, param?: string): string {
  if (id === 'home') return '#/'
  return param === undefined ? `#/${id}` : `#/${id}/${encodeURIComponent(param)}`
}

const subscribe = (onChange: () => void): (() => void) => {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

const currentHash = (): string => window.location.hash

export function parseHash(hash: string): CurrentRoute {
  const [id = '', param] = hash.replace(/^#\/?/, '').split('/')
  const route = ROUTES.find((r) => r.id === id) ?? HOME
  return { ...route, param: param && route.id === id ? decodeURIComponent(param) : null }
}

export function useRoute(): CurrentRoute {
  return parseHash(useSyncExternalStore(subscribe, currentHash))
}
