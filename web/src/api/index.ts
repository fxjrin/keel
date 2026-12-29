import { type DeskApi, createDeskApi } from './client'

const DEFAULT_API = 'http://localhost:8788'

// Vite replaces both flags at build time, so production builds drop the fixture import.
const useFixtures = import.meta.env.DEV && import.meta.env.VITE_KEEL_FIXTURES === '1'

export const dataSource: 'live' | 'fixtures' = useFixtures ? 'fixtures' : 'live'

export const deskApi: DeskApi = useFixtures
  ? {
      baseUrl: 'fixtures',
      desk: async (signal) => (await import('@/fixtures/api')).fixtureApi.desk(signal),
      series: async (venueId, signal) =>
        (await import('@/fixtures/api')).fixtureApi.series(venueId, signal),
      replay: async (signal) => (await import('@/fixtures/api')).fixtureApi.replay(signal),
      replayVenue: async (venueId, signal) =>
        (await import('@/fixtures/api')).fixtureApi.replayVenue(venueId, signal),
    }
  : createDeskApi(import.meta.env.VITE_KEEL_API ?? DEFAULT_API)

export { DeskApiError, type DeskApi } from './client'
export type * from './types'
