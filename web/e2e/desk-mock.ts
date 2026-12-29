import type { Page } from '@playwright/test'
import { deskFixture } from '../src/fixtures/desk'
import { replaySummaryFixture, venueReplayFixture } from '../src/fixtures/replay'
import { seriesFixture } from '../src/fixtures/series'

export const CORS = { 'access-control-allow-origin': '*' }

const lastSegment = (url: string): string =>
  decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '')

/** Answers the desk API from the fixtures: /desk, /series/:venue, /replay, /replay/:venue. */
export async function serveDesk(page: Page): Promise<void> {
  await page.route('**/desk', (route) =>
    route.fulfill({ json: deskFixture(new Date()), headers: CORS }),
  )
  await page.route('**/series/*', (route) => {
    const series = seriesFixture(lastSegment(route.request().url()), new Date())
    return series
      ? route.fulfill({ json: series, headers: CORS })
      : route.fulfill({ status: 404, json: { error: 'unknown venue' }, headers: CORS })
  })
  await page.route('**/replay', (route) =>
    route.fulfill({ json: replaySummaryFixture(), headers: CORS }),
  )
  await page.route('**/replay/*', (route) => {
    const replay = venueReplayFixture(lastSegment(route.request().url()))
    return replay
      ? route.fulfill({ json: replay, headers: CORS })
      : route.fulfill({ status: 404, json: { error: 'unknown venue' }, headers: CORS })
  })
}
