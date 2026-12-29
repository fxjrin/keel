import { Keypair } from '@stellar/stellar-sdk'
import { type Signer, keypairSigner } from '@keel/keeper/browser'

// Holds testnet money only, so it may live in the browser and survive a reload.
const TEST_KEY = 'keel-test-account'
const KIND_KEY = 'keel-session'

export interface Session {
  kind: 'test' | 'wallet'
  signer: Signer
}

function testSession(): Session {
  const saved = localStorage.getItem(TEST_KEY)
  const keypair = saved ? Keypair.fromSecret(saved) : Keypair.random()
  localStorage.setItem(TEST_KEY, keypair.secret())
  return { kind: 'test', signer: keypairSigner(keypair) }
}

async function walletSession(): Promise<Session> {
  const { connectWallet } = await import('./wallets')
  return { kind: 'wallet', signer: await connectWallet() }
}

export async function openSession(kind: Session['kind']): Promise<Session> {
  const session = kind === 'test' ? testSession() : await walletSession()
  localStorage.setItem(KIND_KEY, kind)
  return session
}

/** The test account from an earlier visit. A wallet asks again, so it never reconnects alone. */
export function savedSession(): Session | null {
  return localStorage.getItem(KIND_KEY) === 'test' && localStorage.getItem(TEST_KEY)
    ? testSession()
    : null
}

/** Signs out; the test key stays, so its money and rules are there on return. */
export function closeSession(): void {
  localStorage.removeItem(KIND_KEY)
}

const mandateKey = (address: string): string => `keel-mandate-${address}`

export function savedMandate(address: string): number | null {
  const id = Number(localStorage.getItem(mandateKey(address)))
  return Number.isInteger(id) && id > 0 ? id : null
}

export const saveMandate = (address: string, id: number): void =>
  localStorage.setItem(mandateKey(address), String(id))
