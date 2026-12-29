import { xdr } from '@stellar/stellar-sdk'
import { describe, expect, it } from 'vitest'
import { contractErrorCode, contractErrorFromEvents } from '../src/chain.js'

const diagnostic = (topics: xdr.ScVal[]): xdr.DiagnosticEvent =>
  new xdr.DiagnosticEvent({
    inSuccessfulContractCall: false,
    event: new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      contractId: null,
      type: xdr.ContractEventType.diagnostic,
      body: xdr.ContractEventBody.v0(
        new xdr.ContractEventV0({ topics, data: xdr.ScVal.scvVoid() }),
      ),
    }),
  })

describe('contractErrorCode', () => {
  it('finds the first contract error in a simulation error text', () => {
    expect(
      contractErrorCode('HostError: Error(Contract, #1212)\n\nEvent log (newest first):'),
    ).toBe(1212)
    expect(contractErrorCode('HostError: Error(Auth, InvalidAction)')).toBeUndefined()
  })
})

describe('contractErrorFromEvents', () => {
  it('reads the contract error topic of a failed transaction', () => {
    const events = [
      diagnostic([xdr.ScVal.scvSymbol('fn_call')]),
      diagnostic([xdr.ScVal.scvSymbol('error'), xdr.ScVal.scvError(xdr.ScError.sceContract(1217))]),
    ]
    expect(contractErrorFromEvents(events)).toBe(1217)
  })

  it('ignores host errors that carry no contract code', () => {
    const events = [
      diagnostic([xdr.ScVal.scvError(xdr.ScError.sceAuth(xdr.ScErrorCode.scecInvalidAction))]),
    ]
    expect(contractErrorFromEvents(events)).toBeUndefined()
    expect(contractErrorFromEvents([])).toBeUndefined()
  })
})
