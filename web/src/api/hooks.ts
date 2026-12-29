import { useCallback, useEffect, useState } from 'react'
import { type DeskApi, DeskApiError } from './client'
import type { DeskSnapshot, ReplaySummary, VenueReplay, VenueSeries } from './types'

const POLL_MS = 30_000

const toApiError = (error: unknown): DeskApiError =>
  error instanceof DeskApiError ? error : new DeskApiError('invalid', 'Unexpected response')

export type DeskState =
  | { status: 'loading' }
  | { status: 'down'; error: DeskApiError; retrying: boolean }
  | {
      status: 'ready'
      snapshot: DeskSnapshot
      /** Counts successful loads, so the first render can skip update motion. */
      revision: number
      /** The latest refresh failed; the snapshot is the last one that loaded. */
      refreshError: DeskApiError | null
    }

export function useDesk(api: DeskApi): { state: DeskState; retry: () => void } {
  const [state, setState] = useState<DeskState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async (): Promise<void> => {
      try {
        const snapshot = await api.desk(controller.signal)
        setState((prev) => ({
          status: 'ready',
          snapshot,
          revision: prev.status === 'ready' ? prev.revision + 1 : 1,
          refreshError: null,
        }))
      } catch (error) {
        if (controller.signal.aborted) return
        const apiError = toApiError(error)
        setState((prev) =>
          prev.status === 'ready'
            ? { ...prev, refreshError: apiError }
            : { status: 'down', error: apiError, retrying: false },
        )
      }
      timer = setTimeout(() => void load(), POLL_MS)
    }
    void load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [api, attempt])

  const retry = useCallback(() => {
    setState((prev) => (prev.status === 'down' ? { ...prev, retrying: true } : prev))
    setAttempt((n) => n + 1)
  }, [])

  return { state, retry }
}

export type ResourceState<T> =
  { status: 'loading' } | { status: 'error'; error: DeskApiError } | { status: 'ready'; data: T }

interface ResourceResult<T> {
  key: string
  attempt: number
  state: ResourceState<T>
}

export type Fetcher<T> = (api: DeskApi, key: string, signal: AbortSignal) => Promise<T>

/**
 * Loads one resource per key and reloads on retry; a null key loads nothing. `fetcher` must be
 * a stable function, such as one defined at module level.
 */
export function useResource<T>(
  api: DeskApi,
  key: string | null,
  fetcher: Fetcher<T>,
): { state: ResourceState<T>; retry: () => void } {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<ResourceResult<T> | null>(null)

  useEffect(() => {
    if (key === null) return
    const controller = new AbortController()
    fetcher(api, key, controller.signal).then(
      (data) => setResult({ key, attempt, state: { status: 'ready', data } }),
      (error: unknown) => {
        if (controller.signal.aborted) return
        setResult({ key, attempt, state: { status: 'error', error: toApiError(error) } })
      },
    )
    return () => controller.abort()
  }, [api, key, fetcher, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  // A result for another key or an earlier attempt means the current request is in flight.
  const current = result && result.key === key && result.attempt === attempt
  return { state: current ? result.state : { status: 'loading' }, retry }
}

const fetchSeries: Fetcher<VenueSeries> = (api, venueId, signal) => api.series(venueId, signal)
const fetchReplay: Fetcher<ReplaySummary> = (api, _key, signal) => api.replay(signal)
const fetchReplayVenue: Fetcher<VenueReplay> = (api, venueId, signal) =>
  api.replayVenue(venueId, signal)

// The summary has no id of its own; one fixed key loads it once per mount.
const SUMMARY_KEY = 'summary'

export const useSeries = (api: DeskApi, venueId: string | null) =>
  useResource(api, venueId, fetchSeries)

export const useReplaySummary = (api: DeskApi) => useResource(api, SUMMARY_KEY, fetchReplay)

export const useReplayVenue = (api: DeskApi, venueId: string | null) =>
  useResource(api, venueId, fetchReplayVenue)

/** Wall-clock time that re-renders every `intervalMs`, for ages such as "updated 40 s ago". */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}
