import { Suspense, lazy } from 'react'
import { dataSource } from '@/api'
import { Shell } from '@/components/Shell'
import { Skeleton } from '@/components/ui/skeleton'
import { type CurrentRoute, useRoute } from '@/lib/route'
import { DeskPage } from '@/pages/desk/DeskPage'
import { HomePage } from '@/pages/home/HomePage'
import { ReplayPage } from '@/pages/replay/ReplayPage'

// The testnet pages carry the Stellar SDK, so they load only when opened.
const PoolsPage = lazy(() =>
  import('@/pages/pools/PoolsPage').then((module) => ({ default: module.PoolsPage })),
)
const IssuerPage = lazy(() =>
  import('@/pages/issuer/IssuerPage').then((module) => ({ default: module.IssuerPage })),
)
const MandatePage = lazy(() =>
  import('@/pages/mandate/MandatePage').then((module) => ({ default: module.MandatePage })),
)

function Page({ route }: { route: CurrentRoute }) {
  switch (route.id) {
    case 'home':
      return <HomePage />
    case 'pools':
      return <PoolsPage poolId={route.param} />
    case 'market':
      return <DeskPage />
    case 'issuer':
      return <IssuerPage />
    case 'rules':
      return <MandatePage />
    case 'replay':
      return <ReplayPage venueParam={route.param} />
  }
}

export function App() {
  const route = useRoute()
  const networkLabel =
    dataSource === 'fixtures' && route.network !== 'testnet' ? 'Fixture data' : null
  return (
    <Shell route={route} networkLabel={networkLabel}>
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
        <Page route={route} />
      </Suspense>
    </Shell>
  )
}
