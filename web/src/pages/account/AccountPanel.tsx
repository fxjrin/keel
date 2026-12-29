import { WalletIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { CoinAvatar } from '@/components/CoinAvatar'
import { AccountLink, TxLink } from '@/components/ExplorerLink'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { getTestMoney } from '@/testnet/actions'
import { run, signIn, signOut, useConsole } from '@/testnet/console'
import { COIN, QUOTE } from '@/testnet/setup'
import { tokenText } from '../pools/amounts'
import { ActionButton, ProblemNote } from './ActionButton'

function Way({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col items-start gap-3 rounded-2xl border p-5">
      <h3 className="text-xl font-semibold">{title}</h3>
      {children}
    </section>
  )
}

/** The two ways in: the visitor's own wallet, or a throwaway account made here. */
export function SignIn() {
  return (
    <div className="flex flex-col gap-4">
      <Way title="Stellar wallet">
        <p className="text-muted-foreground">
          Varial (formerly Freighter), xBull, LOBSTR, Albedo and others, set to Testnet. Every
          transaction opens in your wallet first.
        </p>
        <ActionButton
          at="sign-in-wallet"
          size="lg"
          className="w-full"
          onClick={() => void signIn('wallet')}
        >
          <WalletIcon aria-hidden="true" />
          Choose a wallet
        </ActionButton>
        <ProblemNote at="sign-in-wallet" />
      </Way>
      <Way title="No wallet?">
        <p className="text-muted-foreground">
          Make a test account in this browser. It holds test money only and still calls the real
          contract on testnet.
        </p>
        <ActionButton
          at="sign-in-test"
          size="lg"
          variant="outline"
          className="w-full"
          onClick={() => void signIn('test')}
        >
          Create a test account
        </ActionButton>
        <ProblemNote at="sign-in-test" />
      </Way>
    </div>
  )
}

function Held({ code, issuer, amount }: { code: string; issuer: string; amount: bigint }) {
  return (
    <div className="flex items-center gap-3 border-b py-3">
      <dt className="flex items-center gap-3 font-medium">
        <CoinAvatar code={code} issuer={issuer} />
        {code}
      </dt>
      <dd className="ml-auto text-lg font-semibold">{tokenText(amount, '').trim()}</dd>
    </div>
  )
}

/** Test USDC for an account that has none; without it there is nothing to trade or protect. */
export function GetTestMoney() {
  const signer = useConsole().session?.signer
  if (!signer) return null
  return (
    <div className="flex flex-col gap-2">
      <ActionButton
        at="money"
        size="lg"
        className="w-full"
        onClick={() =>
          void run('money', async () => ({
            text: 'Got 500 test USDC',
            hash: await getTestMoney(signer),
          }))
        }
      >
        Get 500 test USDC
      </ActionButton>
      <p className="text-sm text-muted-foreground">
        Free. Funds the account with test XLM and buys the USDC on the testnet exchange.
      </p>
      <ProblemNote at="money" />
    </div>
  )
}

/** The signed-in account, what it holds and everything it did on this visit. */
export function Account() {
  const { session, balances, entries } = useConsole()
  if (!session) return null
  const empty = balances !== null && balances.quote === 0n && balances.coin === 0n
  return (
    <div className="flex flex-col gap-8">
      <section aria-label="Your account" className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <AccountLink id={session.signer.address} network="testnet" />
          <Button variant="outline" size="sm" onClick={signOut}>
            Disconnect
          </Button>
        </div>
        {balances ? (
          <dl>
            <Held code={QUOTE.code} issuer={QUOTE.issuer} amount={balances.quote} />
            <Held code={COIN.code} issuer={COIN.issuer} amount={balances.coin} />
          </dl>
        ) : (
          <Skeleton className="h-28 w-full rounded-lg" />
        )}
        {empty && <GetTestMoney />}
      </section>
      {entries.length > 0 && (
        <section aria-labelledby="done" className="flex flex-col gap-1">
          <h3 id="done" className="text-lg font-semibold">
            What you did
          </h3>
          <ol className="flex flex-col">
            {entries.map((entry) => (
              <li key={entry.hash} className="flex flex-col gap-0.5 border-b py-3">
                <span>{entry.text}</span>
                <TxLink hash={entry.hash} network="testnet" />
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  )
}
