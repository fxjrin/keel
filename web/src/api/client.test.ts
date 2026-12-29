import { describe, expect, it } from 'vitest'
import { deskFixture } from '@/fixtures/desk'
import { DeskApiError, createDeskApi } from './client'

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const kindOf = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return error instanceof DeskApiError ? error.kind : 'other'
  }
}

describe('createDeskApi', () => {
  it('parses a desk snapshot and calls the configured base without a double slash', async () => {
    const urls: string[] = []
    const snapshot = deskFixture(new Date('2026-12-19T18:00:00Z'))
    const api = createDeskApi('http://localhost:8788/', async (url) => {
      urls.push(url)
      return json(snapshot)
    })
    const desk = await api.desk()
    expect(urls).toEqual(['http://localhost:8788/desk'])
    expect(desk.rows).toHaveLength(snapshot.rows.length)
  })

  it('encodes the venue id in the series path', async () => {
    const urls: string[] = []
    const api = createDeskApi('http://x', async (url) => {
      urls.push(url)
      return json({ venue: 'a b', label: 'A', coin: 'A', quote: 'B', line: [], trades: [] })
    })
    await api.series('a b')
    expect(urls).toEqual(['http://x/series/a%20b'])
  })

  it('maps failures to error kinds', async () => {
    const failing = createDeskApi('http://x', async () => {
      throw new TypeError('Failed to fetch')
    })
    expect(await kindOf(failing.desk())).toBe('unreachable')
    expect(await kindOf(createDeskApi('http://x', async () => json({}, 503)).desk())).toBe(
      'no-sample',
    )
    expect(await kindOf(createDeskApi('http://x', async () => json({}, 404)).series('z'))).toBe(
      'not-found',
    )
    expect(await kindOf(createDeskApi('http://x', async () => json({}, 500)).desk())).toBe('http')
    expect(await kindOf(createDeskApi('http://x', async () => json({ rows: 1 })).desk())).toBe(
      'invalid',
    )
  })
})
