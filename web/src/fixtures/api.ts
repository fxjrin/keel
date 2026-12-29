// Test and development fixture only. It is never bundled into production builds.
import { type DeskApi, DeskApiError } from '@/api/client'
import { deskFixture } from './desk'
import { replaySummaryFixture, venueReplayFixture } from './replay'
import { seriesFixture } from './series'

export const fixtureApi: DeskApi = {
  baseUrl: 'fixtures',
  desk: async () => deskFixture(new Date()),
  series: async (venueId) => {
    const series = seriesFixture(venueId, new Date())
    if (!series) throw new DeskApiError('not-found', `No fixture for ${venueId}`)
    return series
  },
  replay: async () => replaySummaryFixture(),
  replayVenue: async (venueId) => {
    const replay = venueReplayFixture(venueId)
    if (!replay) throw new DeskApiError('not-found', `No replay fixture for ${venueId}`)
    return replay
  },
}
