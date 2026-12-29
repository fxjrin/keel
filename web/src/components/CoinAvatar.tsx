import circleEurc from '@/assets/tokens/circle-eurc.png'
import circleUsdc from '@/assets/tokens/circle-usdc.svg'
import { cn } from '@/lib/utils'
import { CoinFlag } from './CoinFlag'

// Only Circle's own assets get Circle's marks; every other coin, including other EURC issuers,
// gets the flag of its currency.
const CIRCLE_LOGOS: Readonly<Record<string, string>> = {
  'USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN': circleUsdc,
  'EURC:GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2': circleEurc,
  'EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO': circleEurc,
  'USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5': circleUsdc,
}

interface CoinAvatarProps {
  code: string
  issuer: string | null
  className?: string
}

export function CoinAvatar({ code, issuer, className }: CoinAvatarProps) {
  const logo = issuer === null ? undefined : CIRCLE_LOGOS[`${code}:${issuer}`]
  if (logo) {
    return (
      <img
        src={logo}
        alt=""
        width={32}
        height={32}
        className={cn('size-8 shrink-0 rounded-full', className)}
      />
    )
  }
  return <CoinFlag coin={code} className={cn('size-8', className)} />
}
