import type { rpc } from '@stellar/stellar-sdk'
import { describe, expect, it } from 'vitest'
import { readEvents } from './chain'

const LATEST = 30_000
const SPAN = 10_000

const cursorAt = (ledger: number): string => `${(BigInt(ledger) << 32n).toString()}-4294967295`

/** Answers like testnet: each call scans a limited span of ledgers and hands back a cursor. */
function spanServer() {
  const calls: rpc.Api.GetEventsRequest[] = []
  const getEvents = async (request: rpc.Api.GetEventsRequest) => {
    calls.push(request)
    const from =
      request.cursor === undefined
        ? (request.startLedger ?? 0)
        : Number(BigInt(request.cursor.split('-')[0]!) >> 32n)
    return {
      events: [],
      cursor: cursorAt(Math.min(from + SPAN, LATEST)),
      latestLedger: LATEST,
    } as unknown as rpc.Api.GetEventsResponse
  }
  return { calls, server: { getEvents } }
}

describe('readEvents', () => {
  it('keeps going through empty pages until it reaches the newest ledger', async () => {
    const { calls, server } = spanServer()
    const page = await readEvents({ server }, [], { startLedger: 1 })
    expect(calls).toHaveLength(3)
    expect(page.cursor).toBe(cursorAt(LATEST))
  })

  it('asks once when the cursor is already at the newest ledger', async () => {
    const { calls, server } = spanServer()
    await readEvents({ server }, [], { cursor: cursorAt(LATEST) })
    expect(calls).toHaveLength(1)
  })
})
