import { ArrowRightIcon } from 'lucide-react'
import mainnet from '../../../../deployments/mainnet.json'
import { ContractLink, TxLink } from '@/components/ExplorerLink'
import { ProtocolMark } from '@/components/ProtocolMark'
import { TokenAmount } from '@/components/TokenAmount'
import { unitValueNumber } from '@/lib/peg'
import { venueLabel } from '@/testnet/lane'

const USDC = { code: 'USDC', issuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN' }
const KINDS = {
  CBTGLCDJ2DFOZF7C73ITBACMNX2MFCT3ETJALUSYFACKQBTKIOLXXUQK: 'aquarius',
  CBLUZUK66IKB6MT6T65PJTAT5KTII3QUTXP2Y4JPP4HEM6RYGDJ24U4B: 'soroswap',
} as const

const REPAIRS = mainnet.repairs.slice(0, 2).map((repair) => ({
  ...repair,
  kind: KINDS[repair.pool as keyof typeof KINDS],
}))

/** The recorded repairs of the real NGNC pools, and what other traders did right after. */
export function MainnetRepairs() {
  return (
    <div className="flex flex-col gap-8">
      <ul className="grid gap-4 md:grid-cols-2">
        {REPAIRS.map((repair) => (
          <li key={repair.tx} className="flex flex-col gap-5 rounded-2xl border bg-card p-5 md:p-6">
            <h3 className="flex items-center gap-2 text-lg font-semibold">
              <ProtocolMark protocol={repair.kind} />
              NGNC / USDC on {venueLabel(repair.kind)}
            </h3>
            <p className="flex items-center gap-4 text-4xl font-semibold tracking-tight md:text-5xl">
              <span className="text-bad-11">{unitValueNumber(repair.fromBps)}</span>
              <ArrowRightIcon aria-label="to" className="size-6 shrink-0 text-muted-foreground" />
              <span className="text-good-11">{unitValueNumber(repair.toBps)}</span>
            </p>
            <p className="flex flex-wrap items-baseline justify-between gap-3 text-muted-foreground">
              <span>
                The treasury paid{' '}
                <TokenAmount
                  raw={BigInt(repair.paid)}
                  token={USDC}
                  className="font-semibold text-foreground"
                />
              </span>
              <TxLink hash={repair.tx} network="public" />
            </p>
          </li>
        ))}
      </ul>
      <div className="flex max-w-3xl flex-col items-start gap-3 text-lg text-muted-foreground">
        <p>
          We paid with our own money and do not issue NGNC. Within ten seconds a trading bot brought
          cheaper NGNC from other pools, and both prices fell back to about 3% below the naira.
          Three minutes later the Aquarius pool was 6% below. One repair does not hold a price. An
          issuer needs keepers all day and a budget to match, and it gains only if it redeems the
          coin at full value.
        </p>
        <ContractLink id={mainnet.contractId} network="public" />
      </div>
    </div>
  )
}
