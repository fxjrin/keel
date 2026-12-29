import { join } from 'node:path'
import { loadConfig } from './config.js'
import { openEventLog } from './history.js'
import { type MarketCheck, marketCheck } from './market.js'
import { isReplayable } from './replay.js'
import { type VerifiedVenues, notesFor, runVenue, susdCheck } from './replay-checks.js'
import { replaySummaryPath, replayVenuePath } from './replay-files.js'
import { readJson, writeJson } from './store.js'
import { TOKENS, type TokenKey, VENUES } from './venues.js'

const ASSUMPTIONS = [
  'Exogenous swaps keep their recorded input amount and direction; the output is recomputed on the kept pool with the venue swap math (Aquarius: fee rounded up, half of it leaving the reserves; Soroswap: router quote).',
  'Every recorded swap is treated as independent. Router legs and arbitrage would route differently against a kept pool, and flow that a pool at fair would draw from other venues is not modelled.',
  'Keel checks after every ledger with a venue or Reflector event and at each weekend band change, and its rebalance lands before the next recorded event.',
  'The keeper sizes each rebalance in closed form so the marginal price, fee included, lands at fair, clipped where the average price reaches the band and by the per-trade and daily caps, then checked against the exact pool math.',
  'Fair price = Reflector FX price of the coin currency / Reflector CEX price of the quote, from the update events in force at each ledger. sUSD has no Reflector feed and is valued at 1 USD.',
  'Mandate: band 50 bps, weekend band 100 bps (Friday 21:00 to Sunday 21:00 UTC), per-trade cap 5% of the pool value at fair at the window start, daily cap 4 times that, keeper share min(20%, fee / weekend band) capped at 1% of the per-trade cap, oracle max age 900 s, USDC depeg 50 bps, Circle EURC source gap 75 bps.',
  'Edge and bounty follow the contract rules and rounding. The treasury is assumed to hold the inventory each rebalance needs; the peak spend is reported. Keeper gas is not deducted.',
  'Liquidity deposits and withdrawals scale the kept pool by the same sqrt(k) ratio as the observed pool.',
  'Hours outside the band are time weighted between events; deviation is the reserve-ratio spot against the buy-side fair price.',
]

const config = loadConfig()
const offline = process.argv.includes('--offline')
const log = await openEventLog(config.rpcUrl, config.evidenceDir)
const verified = await readJson<VerifiedVenues>(join(config.evidenceDir, 'mainnet-venues.json'))
if (!verified || !Array.isArray(verified.venues)) {
  throw new Error('evidence/mainnet-venues.json is missing; run pnpm --filter @keel/desk verify')
}
const oracle = [...log.events('reflector-fx'), ...log.events('reflector-cex')]
const replayed = VENUES.filter(isReplayable)
const runs = replayed.map((venue) => ({ venue, ...runVenue(log, verified, venue, oracle) }))
const from = runs.map((r) => r.replay.window.start).sort()[0]!
const to = runs
  .map((r) => r.replay.window.end)
  .sort()
  .at(-1)!
const susd = susdCheck(log, verified, from, to)

const coins = [...new Set<TokenKey>([...replayed.map((v) => v.coin), 'SUSD'])]
const markets = new Map<TokenKey, MarketCheck>(
  offline
    ? []
    : await Promise.all(
        coins.map(async (coin) => {
          const check = await marketCheck(
            config.horizonUrl,
            log.book(),
            coin,
            'USDC',
            Date.parse(from),
            Date.parse(to),
          )
          return [coin, check] as const
        }),
      ),
)

for (const { venue, replay, reserveRead } of runs) {
  await writeJson(replayVenuePath(config.evidenceDir, venue.id), {
    generated_at: new Date().toISOString(),
    ...replay,
    checks: { reserve_read: reserveRead },
    notes: notesFor(venue, markets.get(venue.coin), susd),
  })
}

const rows = runs.map(({ venue, replay: r, reserveRead }) => ({
  venue: r.venue,
  label: r.label,
  coin: r.coin,
  quote: r.quote,
  fee_bps: r.fee_bps,
  window_hours: r.window.hours,
  exogenous_trades: r.exogenous.trades,
  exogenous_notional_usd: r.exogenous.notional_usd,
  observed_hours_outside_band: r.observed.hours_outside_band,
  kept_hours_outside_band: r.kept.hours_outside_band,
  observed_worst_bps: r.observed.worst_deviation_bps,
  kept_worst_bps: r.kept.worst_deviation_bps,
  observed_mean_abs_bps: r.observed.mean_abs_deviation_bps,
  kept_mean_abs_bps: r.kept.mean_abs_deviation_bps,
  interventions: r.keel.interventions,
  notional_usd: r.keel.notional_usd,
  edge_usd: r.keel.edge_usd,
  bounty_usd: r.keel.bounty_usd,
  treasury_net_usd: r.keel.treasury_net_usd,
  market_vwap_deviation_bps: markets.get(venue.coin)?.vwap_deviation_bps ?? null,
  exact_swaps: `${r.reconstruction.exact_swaps}/${r.reconstruction.swaps}`,
  reserve_read_matches: reserveRead?.matches ?? null,
}))

const excluded = VENUES.filter((v) => !isReplayable(v)).map((v) => ({
  venue: v.id,
  reason:
    TOKENS[v.coin].usd === null || TOKENS[v.quote].usd === null
      ? 'no Reflector price for one of the tokens, so no fair price'
      : 'not a constant-product pool; keel trades constant-product venues only',
}))

await writeJson(replaySummaryPath(config.evidenceDir), {
  generated_at: new Date().toISOString(),
  window: { start: from, end: to },
  assumptions: ASSUMPTIONS,
  venues: rows,
  excluded,
  susd_check: susd,
  market_checks: offline ? null : Object.fromEntries(markets),
})

for (const row of rows) {
  process.stdout.write(
    `${row.venue}: ${row.exogenous_trades} trades, outside band ${row.observed_hours_outside_band} h` +
      ` -> ${row.kept_hours_outside_band} h, ${row.interventions} rebalances ($${row.notional_usd}),` +
      ` edge $${row.edge_usd}, bounty $${row.bounty_usd}, worst ${row.observed_worst_bps}` +
      ` -> ${row.kept_worst_bps} bps, exact swaps ${row.exact_swaps}\n`,
  )
}
process.stdout.write(`wrote ${runs.length} venue files and summary.json to evidence/replay\n`)
