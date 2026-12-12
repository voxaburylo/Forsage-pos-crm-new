import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { extractVehicle, FREE_VIN_DECODER_URL } from '../vinDecoder.js'

describe('VIN-декодер (12.12.2026)', () => {
  it('безкоштовна база NHTSA: марка, модель, рік', () => {
    expect(extractVehicle({ Results: [{ Make: 'KIA', Model: 'Rio', ModelYear: '2006', ErrorCode: '1,5,14' }] }))
      .toEqual({ make: 'KIA', model: 'Rio', year: '2006' })
    expect(extractVehicle({ Results: [{ Make: 'VOLKSWAGEN', Model: '', ModelYear: '2008' }] }))
      .toEqual({ make: 'VOLKSWAGEN', model: '', year: '2008' })
  })

  it('старі формати декодерів власника — як були', () => {
    expect(extractVehicle({ Results: [{ Variable: 'Make', Value: 'Skoda' }, { Variable: 'Model', Value: 'Superb' }, { Variable: 'Model Year', Value: '2015' }] }))
      .toEqual({ make: 'Skoda', model: 'Superb', year: '2015' })
    expect(extractVehicle({ brand: 'Seat', model: 'Leon', model_year: 2012 })).toEqual({ make: 'Seat', model: 'Leon', year: '2012' })
  })

  it('без свого декодера — безкоштовна база, і ключ власника туди не йде', () => {
    expect(FREE_VIN_DECODER_URL).toContain('vpic.nhtsa.dot.gov')
    expect(FREE_VIN_DECODER_URL).toContain('{vin}')
    const route = readFileSync(new URL('../../routes/vin.ts', import.meta.url), 'utf8')
    expect(route).toContain("const url = ownUrl || FREE_VIN_DECODER_URL")
    expect(route).toContain("const key = ownUrl ? (settings.vin_decoder_api_key ?? '').trim() : ''")
    expect(route).not.toContain('VIN_DECODER_NOT_CONFIGURED')
  })
})
