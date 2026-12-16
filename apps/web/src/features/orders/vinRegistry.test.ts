import { describe, expect, it } from 'vitest'
import { decodeVinLocal } from './vinDecode'
import { completeDraftCar, lookupVehicle } from './vinLookup'
import { mergeVinDecoded } from './useVinAutofill'
import data from './vinPatterns.json'

describe('Ukrainian offline VIN registry', () => {
  it.each([
    ['WDF63960513000001', 'Mercedes-Benz', 'Vito'],
    ['WDF63981513000001', 'Mercedes-Benz', 'Viano'],
    ['WDB9066331S000001', 'Mercedes-Benz', 'Sprinter'],
    ['W0L0AHL35A2000001', 'Opel', 'Astra'],
    ['VF1BM0C0H34000001', 'Renault', 'Megane'],
    ['SJNFAAJ10U0000001', 'Nissan', 'Qashqai'],
    ['Y6DTF69Y083000001', 'ZAZ', 'Lanos'],
    ['Y6DTF698083000001', 'ZAZ', 'Sens'],
    ['ZFA22300000000001', 'Fiat', 'Doblo'],
    ['КNADE241260000300', 'Kia', 'Rio'],
  ])('%s identifies the family without a server', async (vin, make, model) => {
    expect(decodeVinLocal(vin)).toMatchObject({make,model})
    expect(await lookupVehicle(vin)).toMatchObject({make,model})
  })
  it('does not invent a series or mix the local and remote makes', () => {
    expect(decodeVinLocal('WDF639').model).toBeUndefined()
    expect(decodeVinLocal('ZZZ00000000000000')).toEqual({})
    expect(mergeVinDecoded({make:'Opel'}, {make:'Chevrolet',model:'Cruze'})).toEqual({make:'Opel'})
  })
  it('enriches just the VIN-only car and keeps manual input', () => {
    const vin='WDF63960513000001'
    expect(completeDraftCar({vin})).toEqual({vin,make:'Mercedes-Benz',model:'Vito'})
    for (const car of [{vin,make:'Other'}, {vin,model:'Manual'}, {vin:'WDF63960'}]) {
      expect(completeDraftCar(car)).toBe(car)
    }
  })
  it('ships only short aggregate keys and no duplicate decisions', () => {
    const keys=Object.values(data.codes).flatMap(group=>group.split(' '))
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys.every(k=>/^[A-HJ-NPR-Z0-9]{3,8}(?:\*[A-HJ-NPR-Z0-9])?$/.test(k))).toBe(true)
    expect(data.source).toContain('data.gov.ua')
  })
})
