import { describe, expect, it } from 'vitest'
import { parseCli } from '../src/cli.js'

describe('parseCli', () => {
  it('defaults to every mandate, no delay and a running loop', () => {
    expect(parseCli([])).toEqual({ mandates: [], delayLedgers: 0, once: false })
  })

  it('reads mandates, the delay and --once, after the -- pnpm forwards', () => {
    expect(parseCli(['--', '--mandate', '2', '--mandate', '3', '--delay-ledgers', '3'])).toEqual({
      mandates: [2, 3],
      delayLedgers: 3,
      once: false,
    })
    expect(parseCli(['--once', '--mandate', '1'])).toEqual({
      mandates: [1],
      delayLedgers: 0,
      once: true,
    })
  })

  it('rejects bad numbers, unknown flags and --once with a delay', () => {
    expect(() => parseCli(['--mandate', '0'])).toThrow(/--mandate needs an integer >= 1/)
    expect(() => parseCli(['--delay-ledgers', '-1'])).toThrow()
    expect(() => parseCli(['--delay-ledgers', '1.5'])).toThrow(/--delay-ledgers/)
    expect(() => parseCli(['--fast'])).toThrow()
    expect(() => parseCli(['--once', '--delay-ledgers', '3'])).toThrow(/cannot wait/)
  })
})
