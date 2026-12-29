import {
  DropletsIcon,
  HistoryIcon,
  HouseIcon,
  type LucideIcon,
  MoonIcon,
  ShieldCheckIcon,
  SunIcon,
} from 'lucide-react'
import { type ReactNode, Suspense, lazy } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { NAV, type RouteId, type RouteInfo, routeHref } from '@/lib/route'
import { useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

// The account carries the Stellar SDK, so the first page paints without waiting for it.
const WalletButton = lazy(() =>
  import('@/pages/account/WalletButton').then((module) => ({ default: module.WalletButton })),
)

interface ShellProps {
  route: RouteInfo
  /** Overrides the network label, for example when the desk reads fixtures. */
  networkLabel: string | null
  children: ReactNode
}

const NETWORK_LABEL: Readonly<Record<NonNullable<RouteInfo['network']>, string>> = {
  mainnet: 'Mainnet, read only',
  testnet: 'Testnet',
}

const NAV_ICON: Readonly<Partial<Record<RouteId, LucideIcon>>> = {
  home: HouseIcon,
  pools: DropletsIcon,
  issuer: ShieldCheckIcon,
  replay: HistoryIcon,
}

const FOCUS = 'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

/** A hull with its keel below the waterline: the part that keeps the boat upright. */
function KeelMark() {
  return (
    <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground">
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="currentColor">
        <path d="M3 8.5h18l-3.2 5H6.2Z" />
        <path d="M10.4 13.5h3.2L12 20.5Z" />
      </svg>
    </span>
  )
}

function TopNav({ route }: { route: RouteInfo }) {
  return (
    <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
      {NAV.map((item) => {
        const active = item.matches.includes(route.id)
        return (
          <a
            key={item.target}
            href={routeHref(item.target)}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'inline-flex h-10 items-center rounded-xl px-4 text-base font-semibold text-muted-foreground hover:text-foreground',
              FOCUS,
              active && 'bg-gray-4 text-foreground',
            )}
          >
            {item.label}
          </a>
        )
      })}
    </nav>
  )
}

/** The phone tab bar, within reach of the thumb. */
function TabBar({ route }: { route: RouteInfo }) {
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <div className="grid grid-cols-4">
        {NAV.map((item) => {
          const active = item.matches.includes(route.id)
          const Icon = NAV_ICON[item.target]
          return (
            <a
              key={item.target}
              href={routeHref(item.target)}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium text-muted-foreground',
                FOCUS,
                active && 'text-foreground',
              )}
            >
              <span
                className={cn(
                  'grid h-7 w-12 place-items-center rounded-full',
                  active && 'bg-gray-4',
                )}
              >
                {Icon && <Icon className="size-5" aria-hidden="true" />}
              </span>
              {item.label}
            </a>
          )
        })}
      </div>
    </nav>
  )
}

export function Shell({ route, networkLabel, children }: ShellProps) {
  const { theme, toggle } = useTheme()
  const next = theme === 'dark' ? 'light' : 'dark'
  const label = networkLabel ?? (route.network ? NETWORK_LABEL[route.network] : null)
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b bg-card">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 md:gap-8 md:px-8">
          <a
            href={routeHref('home')}
            className={cn(
              'inline-flex h-11 items-center gap-2 rounded-lg text-xl font-semibold',
              FOCUS,
            )}
          >
            <KeelMark />
            Keel
          </a>
          <TopNav route={route} />
          <div className="ml-auto flex items-center gap-2 md:gap-3">
            {label && <span className="text-sm text-muted-foreground max-lg:hidden">{label}</span>}
            <Suspense fallback={<Skeleton className="h-10 w-32 rounded-xl" />}>
              <WalletButton />
            </Suspense>
            <Button
              variant="ghost"
              size="icon"
              onClick={toggle}
              aria-label={`Switch to ${next} theme`}
              className="max-md:size-11"
            >
              {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 pt-8 pb-28 md:px-8 md:py-12">{children}</main>
      <TabBar route={route} />
    </div>
  )
}
