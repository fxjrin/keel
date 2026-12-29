import { BPS, PRICE_SCALE as P } from '@keel/core'
import { Account, Address, Keypair, type Transaction, type rpc, xdr } from '@stellar/stellar-sdk'
import { describe, expect, it, vi } from 'vitest'
import { createKeeper } from '../src/keeper.js'
import { AQUA, TBRL, USDC, i128, mandateScVal, struct, u32, u64, venue } from './scval.js'

const KEEL = 'CDBCON26QCSYYVX3Y42TQ6WQGDSWXOMIOCE6Y3OK5JOIMJM5TJQJSPL7'
const LEDGER = 6_340_000
const WEDNESDAY_NOON = 1_797_422_400
const FAIR = 17_635_175_271_188n
const COIN_RESERVE = 113_409_703_575n

const statusScVal = (devBps: bigint): xdr.ScVal => {
  const quote = (COIN_RESERVE * FAIR * (BPS + devBps)) / BPS / P
  return xdr.ScVal.scvVec([
    struct({
      venue: venue('AquariusCp', AQUA),
      fair: i128(FAIR),
      spot: i128((quote * P) / COIN_RESERVE),
      deviation_bps: i128(devBps),
      band_bps: u32(50),
      reserve_coin: i128(COIN_RESERVE),
      reserve_quote: i128(quote),
    }),
  ])
}

interface World {
  /** What each contract function returns, or the host error text it fails with. */
  replies: Record<string, xdr.ScVal | string>
  ledger: number
  paused: boolean
}

/** An RPC server stub that answers simulations from `world` and records what was simulated. */
function stubServer(world: World) {
  const simulated: string[] = []
  const sendTransaction = vi.fn()
  const server = {
    getLatestLedger: async () => ({ sequence: world.ledger, closeTime: String(WEDNESDAY_NOON) }),
    getAccount: async (id: string) => new Account(id, '1'),
    sendTransaction,
    simulateTransaction: async (tx: Transaction) => {
      const op = tx.operations[0]
      if (op?.type !== 'invokeHostFunction' || op.func.type !== 'hostFunctionTypeInvokeContract') {
        throw new Error('unexpected operation')
      }
      const fn = String(op.func.invokeContract.functionName)
      const contract = Address.fromScAddress(op.func.invokeContract.contractAddress).toString()
      simulated.push(fn)
      const state = struct({
        paused: xdr.ScVal.scvBool(world.paused),
        day: u64(BigInt(Math.floor(WEDNESDAY_NOON / 86_400))),
        spent_quote: i128(0n),
      })
      const symbol = xdr.ScVal.scvString(contract === TBRL ? 'tBRL' : 'USDC')
      const reply = fn === 'state' ? state : fn === 'symbol' ? symbol : world.replies[fn]
      if (reply === undefined) throw new Error(`no reply for ${fn}`)
      if (typeof reply === 'string')
        return { id: '1', latestLedger: world.ledger, events: [], error: reply, _parsed: true }
      return {
        id: '1',
        latestLedger: world.ledger,
        events: [],
        result: { auth: [], retval: reply },
        _parsed: true,
      }
    },
  }
  return { server: server as unknown as rpc.Server, simulated, sendTransaction }
}

const setup = (world: World, delayLedgers = 0) => {
  const stub = stubServer(world)
  const lines: string[] = []
  const keeper = createKeeper({
    chain: { server: stub.server, networkPassphrase: 'Test SDF Network ; September 2015' },
    keypair: Keypair.random(),
    keel: KEEL,
    mandateIds: [1],
    delayLedgers,
    log: (line) => lines.push(line),
  })
  return { keeper, lines, ...stub }
}

const outsideWorld = (rebalance: xdr.ScVal | string): World => ({
  ledger: LEDGER,
  paused: false,
  replies: {
    status: statusScVal(-180n),
    mandate: mandateScVal([venue('AquariusCp', AQUA)]),
    get_fee_fraction: u32(30),
    balance: i128(10n ** 12n),
    allowance: i128(10n ** 12n),
    rebalance,
  },
})

describe('keeper pass', () => {
  it('logs a race lost in simulation and sends nothing', async () => {
    const { keeper, lines, simulated, sendTransaction } = setup(
      outsideWorld('HostError: Error(Contract, #1212)\n\nEvent log (newest first):'),
    )

    await keeper.tick()

    expect(simulated).toContain('rebalance')
    expect(sendTransaction).not.toHaveBeenCalled()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(
      /mandate=1 venue=0:aquarius:CDQXW dev=-180bps band=50bps buy size=\d+\.\d{7} USDC .* refused in simulation: InsideBand$/,
    )
  })

  it('waits out the delay before it simulates a rebalance', async () => {
    const world = outsideWorld('HostError: Error(Contract, #1212)')
    const { keeper, lines, simulated } = setup(world, 3)

    await keeper.tick()
    world.ledger = LEDGER + 2
    await keeper.tick()

    expect(simulated).not.toContain('rebalance')
    expect(lines).toEqual([expect.stringMatching(/buy outside band, acting from ledger 6340003$/)])
    world.ledger = LEDGER + 3
    await keeper.tick()
    expect(simulated).toContain('rebalance')
  })

  it('logs a paused mandate or a failing oracle once, not every ledger', async () => {
    const world: World = { ...outsideWorld(i128(0n)), paused: true }
    const { keeper, lines } = setup(world)
    await keeper.tick()
    world.ledger += 1
    await keeper.tick()
    expect(lines).toEqual([expect.stringMatching(/mandate=1 paused$/)])

    const stale: World = {
      ...outsideWorld(i128(0n)),
      replies: { ...outsideWorld(i128(0n)).replies, status: 'HostError: Error(Contract, #1208)' },
    }
    const second = setup(stale)
    await second.keeper.tick()
    stale.ledger += 1
    await second.keeper.tick()
    expect(second.lines).toEqual([expect.stringMatching(/mandate=1 unavailable: StaleOracle$/)])
  })

  it('reads token symbols for the log and leaves a venue inside the band alone', async () => {
    const world = outsideWorld(i128(0n))
    const { keeper, lines, simulated } = setup({
      ...world,
      replies: { ...world.replies, status: statusScVal(-20n) },
    })
    await keeper.tick()
    expect(lines).toEqual([expect.stringMatching(/dev=-20bps band=50bps inside band$/)])
    expect(simulated).not.toContain('balance')
    expect(USDC).not.toBe(TBRL)
  })
})
