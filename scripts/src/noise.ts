import { offFair } from './cp.js'
import { cliOptions, loadDemo, recordKeel, runCli, venueViews, withEntry } from './demo.js'
import { parseLaneId } from './lanes.js'
import { MAX_NOISE_BPS, moveVenue, noiseLog } from './noise-trader.js'

const USAGE =
  'usage: pnpm --filter @keel/scripts noise -- --lane b --bps 150 [--venue aquarius|soroswap] [--side below|above]'

function parseBps(text: string | undefined): bigint {
  if (!text || !/^\d+$/.test(text)) throw new Error(`--bps needs a whole number of bps\n${USAGE}`)
  const bps = BigInt(text)
  if (bps < 1n || bps > MAX_NOISE_BPS) throw new Error(`--bps must be 1 to ${MAX_NOISE_BPS}`)
  return bps
}

async function main(): Promise<void> {
  const options = cliOptions(['lane', 'bps', 'venue', 'side'] as const)
  const laneId = parseLaneId(options.lane)
  const bps = parseBps(options.bps)
  const side = options.side ?? 'below'
  if (side !== 'below' && side !== 'above')
    throw new Error(`--side must be below or above\n${USAGE}`)
  const kind = options.venue ?? 'aquarius'
  const demo = loadDemo()
  const views = await venueViews(demo, laneId)
  const view = views.find((v) => v.venue.kind === kind)
  if (!view) throw new Error(`lane ${laneId} trades no ${kind} venue under its mandate`)
  const target = offFair(view.status.fair, bps, side)
  const now = view.status.deviationBps
  // noise only ever pushes a venue further from fair
  if (side === 'below' ? now <= -bps : now >= bps) {
    noiseLog(`lane ${laneId} ${kind} is already ${now} bps from fair; nothing to do`)
    return
  }
  const trade = await moveVenue(demo, laneId, view.idx, target)
  if (!trade) return
  await recordKeel('noise', withEntry(`lane${laneId.toUpperCase()}`, trade))
}

await runCli(main)
