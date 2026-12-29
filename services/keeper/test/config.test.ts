import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Keypair } from '@stellar/stellar-sdk'
import { describe, expect, it } from 'vitest'
import { readDeployment } from '../src/config.js'
import { SECRET_VAR, loadKeeperKey } from '../src/identity.js'

const KEEL = 'CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD'
const token = (code: string) => ({ code, issuer: Keypair.random().publicKey(), sac: KEEL })
const base = {
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
  tokens: { usdc: token('USDC'), eurc: token('EURC'), tbrl: token('tBRL') },
}

const writeJson = (value: unknown): string => {
  const file = join(mkdtempSync(join(tmpdir(), 'keel-keeper-')), 'testnet.json')
  writeFileSync(file, JSON.stringify(value))
  return file
}

describe('readDeployment', () => {
  it('reads the network and the three bounty assets, with no keel section yet', () => {
    const deployment = readDeployment(writeJson(base))
    expect(deployment.keel).toBeUndefined()
    expect(deployment.bountyAssets.map((a) => a.code)).toEqual(['USDC', 'EURC', 'tBRL'])
    expect(deployment.networkPassphrase).toBe(base.networkPassphrase)
  })

  it('reads the keel contract with mandates as a list or a map of lane to id', () => {
    const listed = readDeployment(
      writeJson({ ...base, keel: { contract: KEEL, mandates: [1, 2] } }),
    )
    expect(listed.keel).toEqual({ contract: KEEL, mandates: [1, 2] })
    const mapped = readDeployment(
      writeJson({
        ...base,
        keel: { contractId: KEEL, mandates: { laneA: { id: 1 }, laneB: { id: 2, venues: 2 } } },
      }),
    )
    expect(mapped.keel).toEqual({ contract: KEEL, mandates: [1, 2] })
  })

  it('ignores a keel section without a valid contract or any mandate', () => {
    expect(
      readDeployment(writeJson({ ...base, keel: { contract: 'nope', mandates: [1] } })).keel,
    ).toBeUndefined()
    expect(
      readDeployment(writeJson({ ...base, keel: { contract: KEEL, mandates: [] } })).keel,
    ).toBeUndefined()
  })

  it('fails clearly when a bounty asset is missing', () => {
    const { tbrl: _, ...tokens } = base.tokens
    expect(() => readDeployment(writeJson({ ...base, tokens }))).toThrow(/tokens.tbrl is missing/)
  })
})

describe('loadKeeperKey', () => {
  it('prefers the environment and touches no file', () => {
    const secret = Keypair.random().secret()
    const file = join(mkdtempSync(join(tmpdir(), 'keel-keeper-')), '.keeper.local')
    const { keypair, source } = loadKeeperKey({ [SECRET_VAR]: secret }, file)
    expect([keypair.secret(), source]).toEqual([secret, 'env'])
    expect(() => statSync(file)).toThrow()
  })

  it('creates a key once, owner-only, and reuses it on the next run', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'keel-keeper-')), '.keeper.local')
    const first = loadKeeperKey({}, file)
    const again = loadKeeperKey({}, file)
    expect(first.source).toBe('new')
    expect(again.source).toBe('file')
    expect(again.keypair.publicKey()).toBe(first.keypair.publicKey())
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readFileSync(file, 'utf8')).toContain(`${SECRET_VAR}=S`)
  })
})
