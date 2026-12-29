import { join } from 'node:path'
import { rpc } from '@stellar/stellar-sdk'
import { loadConfig } from './config.js'
import { getHealth } from './events.js'
import { openEventLog } from './history.js'
import { readLayout } from './reads.js'
import { writeJson } from './store.js'
import { summarizeFeed, summarizeVenue } from './summary.js'
import { FEEDS, VENUES } from './venues.js'

const config = loadConfig()
const health = await getHealth(config.rpcUrl)
process.stdout.write(
  `rpc ${config.rpcUrl}: ledgers ${health.oldestLedger}..${health.latestLedger}` +
    ` (retention ${health.ledgerRetentionWindow})\n`,
)

const log = await openEventLog(config.rpcUrl, config.evidenceDir)
const arrived = await log.tail()
process.stdout.write(`${arrived} new events\n`)

const reader = {
  server: new rpc.Server(config.rpcUrl),
  networkPassphrase: config.networkPassphrase,
  source: config.reader,
}
const book = log.book()
const venues = await Promise.all(
  VENUES.map(async (venue) => {
    const { tokens } = await readLayout(reader, venue)
    const coverage = log.coverage(venue.id)
    if (!coverage) throw new Error(`${venue.id} has no coverage after the backfill`)
    return summarizeVenue(venue, tokens, log.events(venue.id), coverage, book)
  }),
)
const feeds = FEEDS.map((feed) => {
  const coverage = log.coverage(feed.id)
  if (!coverage) throw new Error(`${feed.id} has no coverage after the backfill`)
  return summarizeFeed(feed.id, feed.contract, book[feed.feed], coverage)
})

const summary = {
  generated_at: new Date().toISOString(),
  rpc: config.rpcUrl,
  retention_ledgers: health.ledgerRetentionWindow,
  first_ledger: Math.max(...[...venues, ...feeds].map((s) => s.first_ledger)),
  last_ledger: Math.min(...[...venues, ...feeds].map((s) => s.last_ledger)),
  notional_basis: 'USD at the Reflector round in force when each trade closed',
  venues,
  feeds,
}
await writeJson(join(config.evidenceDir, 'backfill', 'summary.json'), summary)

for (const v of venues) {
  process.stdout.write(
    `${v.venue}: ledgers ${v.first_ledger}..${v.last_ledger}, ${v.events} events,` +
      ` ${v.trades} trades ($${v.trades_notional_usd}), ${v.swaps} swaps ($${v.swaps_notional_usd})\n`,
  )
}
for (const f of feeds) {
  process.stdout.write(`${f.feed}: ${f.rounds} rounds ${f.first_round_at}..${f.last_round_at}\n`)
}
