import { useEffect, useSyncExternalStore } from 'react'
import type { VenueStatus } from '@keel/keeper/browser'
import {
  type Balances,
  type MandateNow,
  readBalances,
  readDrawable,
  readMandate,
  readPools,
} from './actions'
import {
  type Session,
  closeSession,
  openSession,
  saveMandate,
  savedMandate,
  savedSession,
} from './session'

const REFRESH_MS = 8_000

export interface Entry {
  text: string
  hash: string
}

export interface Problem {
  /** The control that was used, so the message appears next to it. */
  at: string
  text: string
}

/** What an action reports when it lands. */
export type Report = Entry | readonly Entry[]

export interface Treasury extends MandateNow {
  drawable: Balances
}

export interface Console {
  session: Session | null
  pools: readonly VenueStatus[] | null
  balances: Balances | null
  treasury: Treasury | null
  /** Why the contract gives no prices right now. */
  halted: string | null
  busy: string | null
  problem: Problem | null
  entries: readonly Entry[]
  /** Whether the account panel is open. */
  panel: boolean
}

const SIGNED_OUT = { session: null, balances: null, treasury: null, entries: [], problem: null }

let now: Console = {
  ...SIGNED_OUT,
  session: savedSession(),
  pools: null,
  halted: null,
  busy: null,
  panel: false,
}
const listeners = new Set<() => void>()

function set(change: Partial<Console>): void {
  now = { ...now, ...change }
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : 'Stellar testnet did not answer. Try again.'

const addressNow = (): string | null => now.session?.signer.address ?? null

async function readTreasury(address: string): Promise<Treasury | null> {
  const id = savedMandate(address)
  if (id === null) return null
  const [rules, drawable] = await Promise.all([readMandate(id), readDrawable(address)])
  return { ...rules, drawable }
}

async function refresh(): Promise<void> {
  const address = addressNow()
  const [pools, balances, treasury] = await Promise.allSettled([
    readPools(),
    address ? readBalances(address) : Promise.resolve(null),
    address ? readTreasury(address) : Promise.resolve(null),
  ])
  if (addressNow() !== address) return
  set({
    ...(pools.status === 'fulfilled'
      ? { pools: pools.value, halted: null }
      : { halted: messageOf(pools.reason) }),
    ...(balances.status === 'fulfilled' && { balances: balances.value }),
    ...(treasury.status === 'fulfilled' && { treasury: treasury.value }),
  })
}

/** Runs one ledger action at a time, records what it did and reads the new state. */
export async function run(at: string, action: () => Promise<Report | void>): Promise<void> {
  set({ busy: at, problem: null })
  try {
    const report = await action()
    if (report) {
      const added: readonly Entry[] = 'hash' in report ? [report] : report
      set({ entries: [...[...added].reverse(), ...now.entries] })
    }
  } catch (error) {
    set({ problem: { at, text: messageOf(error) } })
  }
  await refresh()
  set({ busy: null })
}

export const showPanel = (panel: boolean): void => set({ panel })

export async function signIn(kind: Session['kind']): Promise<void> {
  // The wallet picker is a dialog of its own and cannot be used under the panel.
  if (kind === 'wallet') showPanel(false)
  await run(`sign-in-${kind}`, async () => set({ session: await openSession(kind) }))
  if (kind === 'wallet') showPanel(true)
}

export function signOut(): void {
  closeSession()
  set({ ...SIGNED_OUT, panel: false })
}

export function keepMandate(id: number): void {
  const address = addressNow()
  if (address) saveMandate(address, id)
}

export const useConsole = (): Console => useSyncExternalStore(subscribe, () => now)

/** Keeps the pools and the account fresh while a page that shows them is open. */
export function useFreshConsole(): Console {
  const { session } = useConsole()
  const address = session?.signer.address
  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), REFRESH_MS)
    return () => clearInterval(timer)
  }, [address])
  return useConsole()
}
