import { describe, expect, it } from 'vitest'
import { brandSuggestions, carKey, carTextSuggestions, findCarBrand, modelSuggestions, splitCarText, tidyCarName } from './carCatalog'
import { cleanVin, decodeVinLocal, vinMake, vinYear } from './vinDecode'
import { mergeVinDecoded, onlineVinDecoded, vinCarText, vinFillAllowed } from './useVinAutofill'

describe('підказки марки й моделі (12.12.2026)', () => {
  it('почав писати «volksw» — підтягує Volkswagen; кирилицею теж', () => {
    expect(brandSuggestions('volksw')).toEqual(['Volkswagen'])
    expect(brandSuggestions('фольк')).toEqual(['Volkswagen'])
    expect(brandSuggestions('шкод')).toEqual(['Skoda'])
    expect(brandSuggestions('мерс')).toEqual(['Mercedes-Benz'])
    expect(brandSuggestions('хюндай')).toEqual(['Hyundai'])
    expect(brandSuggestions('ре')).toContain('Renault')
  })

  it('порожнє поле — популярні марки; дописана марка — більше не заважає', () => {
    expect(brandSuggestions('')).toHaveLength(8)
    expect(brandSuggestions('Kia')).toEqual([])
  })

  it('моделі вибраної марки, і латиницею, і кирилицею', () => {
    expect(modelSuggestions('Volkswagen', 'go')).toEqual(['Golf', 'Golf Plus'])
    expect(modelSuggestions('фольксваген', 'пасат')).toEqual(['Passat', 'Passat CC'])
    expect(modelSuggestions('Skoda', 'октавія')).toEqual(['Octavia'])
    expect(modelSuggestions('Nissan', 'кашкай')).toEqual(['Qashqai'])
    expect(modelSuggestions('Hyundai', 'гетц')).toEqual(['Getz'])
    expect(modelSuggestions('Невідома', 'go')).toEqual([])
    expect(modelSuggestions('Skoda', 'Octavia')).toEqual([])
  })

  it('одне поле «Марка, модель, рік»: спершу марка, далі її моделі', () => {
    expect(carTextSuggestions('volksw')).toEqual(['Volkswagen '])
    expect(carTextSuggestions('Volkswagen ').slice(0, 2)).toEqual(['Volkswagen Golf ', 'Volkswagen Golf Plus '])
    expect(carTextSuggestions('Volkswagen pas')).toEqual(['Volkswagen Passat ', 'Volkswagen Passat CC '])
    expect(carTextSuggestions('vw')[0]).toBe('Volkswagen Golf ')
    expect(carTextSuggestions('Volkswagen Passat ')).toEqual([])
    expect(carTextSuggestions('Volkswagen Passat 2008')).toEqual([])
    expect(carTextSuggestions('щось незнайоме 2')).toEqual([])
  })

  it('марка на початку рядка — з двох слів теж', () => {
    expect(splitCarText('Land Rover Discovery 2010').brand?.name).toBe('Land Rover')
    expect(splitCarText('Land Rover Discovery 2010').rest).toBe('Discovery 2010')
    expect(findCarBrand('VOLKSWAGEN')?.name).toBe('Volkswagen')
    expect(carKey('Passat')).toBe(carKey('пассат'))
  })

  it('назва з бази NHTSA — як у довіднику', () => {
    expect(tidyCarName('VOLKSWAGEN', 'GOLF')).toEqual({ make: 'Volkswagen', model: 'Golf' })
    expect(tidyCarName('KIA', 'Rio')).toEqual({ make: 'Kia', model: 'Rio' })
    expect(tidyCarName('SOME MAKER', 'X5S')).toEqual({ make: 'Some Maker', model: 'X5s' })
  })
})

describe('VIN без інтернету (12.12.2026)', () => {
  it('марка, модель VW-групи й рік', () => {
    const now = new Date('2026-12-12')
    // 1K is shared by Golf, Golf Plus and Jetta. Do not promise a specific generation.
    expect(decodeVinLocal('WVWZZZ1KZ8W000123', now)).toEqual({ make: 'Volkswagen', year: 2008 })
    expect(decodeVinLocal('WVWZZZ1KZ8P000123', now)).toEqual({ make: 'Volkswagen', model: 'Golf', year: 2008 })
    expect(decodeVinLocal('TMBJJ7NE5L0012345', now)).toEqual({ make: 'Skoda', model: 'Octavia', year: 2020 })
    expect(decodeVinLocal('TMBZZZ1Z5A2012345', now)).toEqual({ make: 'Skoda', model: 'Octavia', year: 2010 })
    expect(decodeVinLocal('KNADE241260000300', now)).toEqual({ make: 'Kia', model: 'Rio', year: 2006 })
    expect(decodeVinLocal('wvw zzz 1k', now)).toEqual({ make: 'Volkswagen' })
  })

  it('рік не вгадуємо для марок без року на 10-му місці й для неповного VIN', () => {
    expect(decodeVinLocal('WDD2040081A123456')).toEqual({ make: 'Mercedes-Benz', model: 'C-Class' })
    expect(decodeVinLocal('VF1BM0C0H34567890')).toEqual({ make: 'Renault', model: 'Megane' })
    expect(vinYear('WVWZZZ1KZ8W00012')).toBeUndefined()
    expect(vinYear('WVWZZZ1KZUW000123')).toBeUndefined()
    expect(decodeVinLocal('ZZZ')).toEqual({})
  })

  it('цикл 30 років: беремо найпізніший рік, що вже був', () => {
    expect(vinYear('WVWZZZ1KZAW000123', new Date('2026-06-01'))).toBe(2010)
    expect(vinYear('WVWZZZ1KZYW000123', new Date('2026-06-01'))).toBe(2000)
    expect(vinYear('WVWZZZ1KZ5W000123', new Date('2026-06-01'))).toBe(2005)
  })

  it('як раніше: марка або «Авто»; пробіли й дефіси не заважають', () => {
    expect(vinMake('JSAFJB43V00123456')).toBe('Suzuki')
    expect(vinMake('XYZ')).toBe('Авто')
    expect(cleanVin('wvw-zzz 1k')).toBe('WVWZZZ1K')
  })
})

describe('заповнення з VIN (12.12.2026)', () => {
  it('поле порожнє або заповнене програмою — можна; своє — ні', () => {
    expect(vinFillAllowed('', undefined)).toBe(true)
    expect(vinFillAllowed('  ', 'Kia')).toBe(true)
    expect(vinFillAllowed('Volkswagen', 'Volkswagen')).toBe(true)
    expect(vinFillAllowed('Seat', 'Volkswagen')).toBe(false)
  })

  it('своє з VIN головніше за інтернет; інтернет додає модель', () => {
    expect(mergeVinDecoded({ make: 'Kia', year: 2006 }, onlineVinDecoded({ make: 'KIA', model: 'Rio', year: '2006' })))
      .toEqual({ make: 'Kia', model: 'Rio', year: 2006 })
    expect(onlineVinDecoded({ make: '', model: '', year: '' })).toEqual({})
    expect(vinCarText({ make: 'Volkswagen', model: 'Golf V', year: 2008 })).toBe('Volkswagen Golf V 2008')
    expect(vinCarText({})).toBeUndefined()
  })
})
