import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { DeskRow, LivePrices } from './desk.js'
import { PRICE_DECIMALS, toNumber } from './math.js'
import type { SeriesPoint } from './series.js'
import { appendJsonl, readJsonl } from './store.js'
import type { Feed } from './venues.js'

/** One venue measurement per sampler pass; prices are 14-decimal quote per coin. */
export interface VenueSample {
  type: 'venue'
  t: string
  ledger: number
  venue: string
  spot: string | null
  fair: string | null
  deviation_bps: number | null
  /** Whole-token [coin, quote] reserves of a constant-product pool. */
  reserves: [number, number] | null
  dollars_to_fair: number | null
  /** SDEX best [bid, ask] in quote per coin. */
  sdex: [number | null, number | null] | null
}

/** Reflector lastprice per symbol as [price with 14 decimals, round time in seconds]. */
export interface OracleSample {
  type: 'oracle'
  t: string
  ledger: number
  fx: Record<string, [string, number] | null>
  cex: Record<string, [string, number] | null>
}

export const samplesPath = (evidenceDir: string, at: Date): string =>
  join(evidenceDir, 'samples', `${at.toISOString().slice(0, 10)}.jsonl`)

export function toSample(row: DeskRow): VenueSample {
  return {
    type: 'venue',
    t: row.updated_at,
    ledger: row.last_ledger,
    venue: row.venue_id,
    spot: row.spot_e14,
    fair: row.fair_e14,
    deviation_bps: row.deviation_bps,
    reserves: row.reserves ? [row.reserves.coin, row.reserves.quote] : null,
    dollars_to_fair: row.dollars_to_fair,
    sdex: row.sdex ? [row.sdex.bid, row.sdex.ask] : null,
  }
}

export function toOracleSample(t: string, ledger: number, prices: LivePrices): OracleSample {
  const compact = (feed: Feed): Record<string, [string, number] | null> =>
    Object.fromEntries(
      Object.entries(prices[feed]).map(([symbol, p]) => [
        symbol,
        p ? [p.price.toString(), p.timestamp] : null,
      ]),
    )
  return { type: 'oracle', t, ledger, fx: compact('fx'), cex: compact('cex') }
}

export function samplePoint(sample: VenueSample): SeriesPoint | null {
  if (sample.spot === null || sample.fair === null || sample.deviation_bps === null) return null
  return {
    t: sample.t,
    ledger: sample.ledger,
    spot: toNumber(BigInt(sample.spot), PRICE_DECIMALS),
    fair: toNumber(BigInt(sample.fair), PRICE_DECIMALS),
    deviation_bps: sample.deviation_bps,
  }
}

export async function appendSamples(
  evidenceDir: string,
  at: Date,
  lines: readonly (VenueSample | OracleSample)[],
): Promise<void> {
  await appendJsonl(samplesPath(evidenceDir, at), lines)
}

/** Every recorded sample point, grouped by venue, oldest first. */
export async function loadSamplePoints(evidenceDir: string): Promise<Map<string, SeriesPoint[]>> {
  const dir = join(evidenceDir, 'samples')
  const files = existsSync(dir)
    ? (await readdir(dir)).filter((f) => f.endsWith('.jsonl')).sort()
    : []
  const lines = (
    await Promise.all(files.map((f) => readJsonl<VenueSample | OracleSample>(join(dir, f))))
  ).flat()
  const byVenue = new Map<string, SeriesPoint[]>()
  for (const line of lines) {
    if (line.type !== 'venue') continue
    const point = samplePoint(line)
    if (!point) continue
    const points = byVenue.get(line.venue)
    if (points) points.push(point)
    else byVenue.set(line.venue, [point])
  }
  return byVenue
}
