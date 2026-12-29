import type { ZodMiniType } from 'zod/mini'
import {
  type DeskSnapshot,
  type ReplaySummary,
  type VenueReplay,
  type VenueSeries,
  deskSnapshotSchema,
  replaySummarySchema,
  venueReplaySchema,
  venueSeriesSchema,
} from './types'

export type DeskApiErrorKind = 'unreachable' | 'no-sample' | 'not-found' | 'http' | 'invalid'

export class DeskApiError extends Error {
  readonly kind: DeskApiErrorKind

  constructor(kind: DeskApiErrorKind, message: string) {
    super(message)
    this.name = 'DeskApiError'
    this.kind = kind
  }
}

export interface DeskApi {
  readonly baseUrl: string
  desk(signal?: AbortSignal): Promise<DeskSnapshot>
  series(venueId: string, signal?: AbortSignal): Promise<VenueSeries>
  replay(signal?: AbortSignal): Promise<ReplaySummary>
  replayVenue(venueId: string, signal?: AbortSignal): Promise<VenueReplay>
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

async function getJson<T>(
  fetchImpl: Fetch,
  url: string,
  schema: ZodMiniType<T>,
  signal: AbortSignal | undefined,
): Promise<T> {
  let response: Response
  try {
    response = await fetchImpl(url, signal ? { signal } : {})
  } catch (error) {
    if (signal?.aborted) throw error
    throw new DeskApiError('unreachable', `No response from ${url}`)
  }
  if (response.status === 503) throw new DeskApiError('no-sample', 'The desk has no sample yet')
  if (response.status === 404) throw new DeskApiError('not-found', `Not found: ${url}`)
  if (!response.ok) throw new DeskApiError('http', `HTTP ${response.status} from ${url}`)
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new DeskApiError('invalid', `Response from ${url} is not JSON`)
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new DeskApiError('invalid', `Unexpected response from ${url}`)
  return parsed.data
}

export function createDeskApi(baseUrl: string, fetchImpl: Fetch = fetch): DeskApi {
  const base = baseUrl.replace(/\/+$/, '')
  return {
    baseUrl: base,
    desk: (signal) => getJson(fetchImpl, `${base}/desk`, deskSnapshotSchema, signal),
    series: (venueId, signal) =>
      getJson(
        fetchImpl,
        `${base}/series/${encodeURIComponent(venueId)}`,
        venueSeriesSchema,
        signal,
      ),
    replay: (signal) => getJson(fetchImpl, `${base}/replay`, replaySummarySchema, signal),
    replayVenue: (venueId, signal) =>
      getJson(
        fetchImpl,
        `${base}/replay/${encodeURIComponent(venueId)}`,
        venueReplaySchema,
        signal,
      ),
  }
}
