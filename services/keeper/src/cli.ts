import { parseArgs } from 'node:util'

export interface CliOptions {
  /** Mandate ids to watch; empty means every mandate listed in the deployment file. */
  mandates: readonly number[]
  delayLedgers: number
  once: boolean
}

export const USAGE = 'usage: pnpm keeper [--mandate ID]... [--delay-ledgers N] [--once]'

const positiveInt = (text: string, flag: string, min: number): number => {
  const value = Number(text)
  if (!/^\d+$/.test(text) || value < min)
    throw new Error(`${flag} needs an integer >= ${min}\n${USAGE}`)
  return value
}

export function parseCli(argv: readonly string[]): CliOptions {
  // pnpm passes the `--` that separates its own flags from the script's
  const args = argv[0] === '--' ? argv.slice(1) : [...argv]
  const { values } = parseArgs({
    args,
    options: {
      mandate: { type: 'string', multiple: true },
      'delay-ledgers': { type: 'string' },
      once: { type: 'boolean' },
    },
    strict: true,
    allowPositionals: false,
  })
  const delayLedgers = positiveInt(values['delay-ledgers'] ?? '0', '--delay-ledgers', 0)
  const once = values.once ?? false
  if (once && delayLedgers > 0) {
    throw new Error(
      `--once acts on the current ledger and cannot wait; drop --delay-ledgers\n${USAGE}`,
    )
  }
  return {
    mandates: (values.mandate ?? []).map((id) => positiveInt(id, '--mandate', 1)),
    delayLedgers,
    once,
  }
}
