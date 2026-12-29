import { TokenAmount } from '@/components/TokenAmount'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { middleTruncate } from '@/lib/format'
import { showPanel, useConsole } from '@/testnet/console'
import { QUOTE } from '@/testnet/setup'
import { Account, SignIn } from './AccountPanel'

/** The header's account control: a way to connect, then the balance, address and history. */
export function WalletButton() {
  const { session, balances, panel } = useConsole()
  return (
    <>
      {session ? (
        <Button variant="outline" onClick={() => showPanel(true)} aria-label="Your account">
          {balances && (
            <span className="border-r pr-2.5 max-md:hidden">
              <TokenAmount raw={balances.quote} token={QUOTE} />
            </span>
          )}
          <span className="pl-1 font-mono text-sm font-medium">
            {middleTruncate(session.signer.address, 4, 4)}
          </span>
        </Button>
      ) : (
        <Button onClick={() => showPanel(true)}>Connect wallet</Button>
      )}
      <Sheet open={panel} onOpenChange={showPanel}>
        <SheetContent className="md:max-w-md">
          <SheetHeader>
            <SheetTitle className="text-2xl">
              {!session
                ? 'Connect to testnet'
                : session.kind === 'test'
                  ? 'Test account'
                  : 'Your wallet'}
            </SheetTitle>
            <SheetDescription className={session ? 'sr-only' : 'text-base'}>
              Keel runs on Stellar testnet. The contract is real and the money is not.
            </SheetDescription>
          </SheetHeader>
          <div className="overflow-y-auto px-5 pb-8">{session ? <Account /> : <SignIn />}</div>
        </SheetContent>
      </Sheet>
    </>
  )
}
