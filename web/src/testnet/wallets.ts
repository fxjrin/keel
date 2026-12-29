import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit/sdk'
import { defaultModules } from '@creit.tech/stellar-wallets-kit/modules/utils'
import { Networks } from '@creit.tech/stellar-wallets-kit/types'
import { type Transaction, TransactionBuilder } from '@stellar/stellar-sdk'
import type { Signer } from '@keel/keeper/browser'
import { PASSPHRASE } from './setup'

// The kit draws its own dialog; the site's colors keep it in place in both themes.
StellarWalletsKit.init({
  network: Networks.TESTNET,
  modules: defaultModules(),
  theme: {
    background: 'var(--card)',
    'background-secondary': 'var(--sand-2)',
    'foreground-strong': 'var(--sand-12)',
    foreground: 'var(--sand-12)',
    'foreground-secondary': 'var(--sand-11)',
    primary: 'var(--sand-12)',
    'primary-foreground': 'var(--sand-1)',
    transparent: 'transparent',
    lighter: 'var(--sand-2)',
    light: 'var(--sand-3)',
    'light-gray': 'var(--sand-7)',
    gray: 'var(--sand-10)',
    danger: 'var(--red-9)',
    border: 'var(--sand-6)',
    shadow: '0 8px 24px rgb(0 0 0 / 0.12)',
    'border-radius': '0.75rem',
    'font-family': 'var(--font-sans)',
  },
})

// Wallets reject with plain objects, and the page only shows real errors.
async function asked<T>(answer: Promise<T>): Promise<T> {
  try {
    return await answer
  } catch (error) {
    if (error instanceof Error) throw error
    const { message } = (error ?? {}) as { message?: unknown }
    throw new Error(typeof message === 'string' ? message : 'The wallet did not answer.', {
      cause: error,
    })
  }
}

async function sign(address: string, tx: Transaction): Promise<Transaction> {
  const { signedTxXdr } = await asked(
    StellarWalletsKit.signTransaction(tx.toXDR(), { address, networkPassphrase: PASSPHRASE }),
  )
  const signed = TransactionBuilder.fromXDR(signedTxXdr, PASSPHRASE)
  if ('innerTransaction' in signed) throw new Error('The wallet returned another transaction.')
  return signed
}

/** Lets the visitor pick any Stellar wallet and returns a signer that asks it every time. */
export async function connectWallet(): Promise<Signer> {
  const { address } = await asked(StellarWalletsKit.authModal())
  return { address, sign: (tx) => sign(address, tx) }
}
