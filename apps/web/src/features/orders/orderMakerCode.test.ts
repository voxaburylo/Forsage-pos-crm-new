import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { articleQuery, brandMatches } from './articleQuery'
import { lineSourceOptions, makerCodedSku, supplierQueryOfSku } from './orderLineSources'
import type { SupplierOffer } from './SupplierOfferSuggestions'

// 12.12.2026: «FG 713 6103 00» — у рядок іде підшипник FAG, а не дешевша прокладка VICTOR REINZ з тим самим номером.
describe('the maker code in front of the number picks that maker', () => {
  it('FG → FAG, ASH → ASHIKA; other makers do not match', () => {
    expect(brandMatches('FAG', ['FG'])).toBe(true)
    expect(brandMatches('ASHIKA', ['ASH'])).toBe(true)
    expect(brandMatches('VICT_REINZ', ['FG'])).toBe(false)
    expect(brandMatches('FEBI BILSTEIN', ['FG'])).toBe(false)
    expect(brandMatches('SACHS', ['SK'])).toBe(false)
    expect(brandMatches('MANN-FILTER', ['МАН'])).toBe(true)
    expect(brandMatches('масляний', ['МАН'])).toBe(false)
  })

  // 12.12.2026 (власник: «і для інших товарів перевір»): частина кодів Автотехнікса не з літер назви бренду.
  it('codes that are not letters of the brand name come from the table', () => {
    expect(brandMatches('MANN-FILTER', ['MF'])).toBe(true)
    expect(brandMatches('INA', ['LK'])).toBe(true)
    expect(brandMatches('LUK', ['LK'])).toBe(true)
    expect(brandMatches('WAI', ['PSH'])).toBe(true)
    expect(brandMatches('INA', ['FG'])).toBe(true)
    expect(brandMatches('BOSCH ROBERT', ['BO'])).toBe(true)
    // Таблиця сувора: код — лише свої бренди.
    expect(brandMatches('BREMBO', ['BO'])).toBe(false)
    expect(brandMatches('BORGWARNER', ['BO'])).toBe(false)
    expect(brandMatches('ASHIKA', ['AS'])).toBe(false)
    expect(brandMatches('AS', ['AS'])).toBe(true)
    // Слова, яких немає в таблиці, — як раніше.
    expect(brandMatches('MANN-FILTER', ['MANN'])).toBe(true)
    expect(brandMatches('CTR', ['CTR'])).toBe(true)
  })

  it('the search reads the code as Autotechnics writes it; a dash in the search stays part of the number', () => {
    expect(articleQuery('FG 713 6103 00')).toEqual({ needles: ['FG713610300', '713610300'], brands: ['FG'] })
    expect(articleQuery('FG 71-36103-00').needles).toContain('713610300')
    // Moog «RE-BJ-2832», Alloid «RA-32127»: літери через дефіс — частина номера.
    expect(articleQuery('RE-BJ-2832')).toEqual({ needles: ['REBJ2832'], brands: [] })
    expect(articleQuery('RA-32127')).toEqual({ needles: ['RA32127'], brands: [] })
  })

  it('a line article with the code and a dash: only for a code from the table and a number right after it', () => {
    expect(makerCodedSku('FG-71-36103-00')).toEqual({ maker: 'FG', number: '71-36103-00' })
    expect(supplierQueryOfSku('FG-71-36103-00')).toBe('FG 71-36103-00')
    expect(makerCodedSku('RE-BJ-2832')).toBeNull()
    expect(makerCodedSku('OX-123/1D')).toBeNull()
    expect(makerCodedSku('W-79')).toBeNull()
    expect(supplierQueryOfSku(' W712/75 ')).toBe('W712/75')
  })

  it('the line «FG-71-36103-00» gets the FAG bearing from Autotechnics, not the gasket', () => {
    const offer = (brand: string, number: string, name: string, price: number): SupplierOffer => ({
      supplier: 'Автотехнікс', supplier_id: null, external_id: brand + ' ' + number, number, brand, name, image_url: null,
      retail_price: price, purchase_price: Math.round(price * 0.77), total_qty: 5, product_id: null,
      stock: [{ warehouse: 'ДНП2', city: null, qty: 5, days_to_ship: 1 }],
    })
    const bearing = offer('FAG', '713 6103 00', 'Підшипник кульковий d>30', 169500)
    const gasket = offer('VICT_REINZ', '71-36103-00', 'Прокладка колектора двигуна металева', 22000)
    const options = lineSourceOptions({ name: 'Підшипник супиці зад/перед', sku: 'FG-71-36103-00' }, [gasket, bearing])
    expect(options).toHaveLength(1)
    expect(options[0]).toMatchObject({ supplier: 'Автотехнікс', brand: 'FAG', buy: Math.round(169500 * 0.77) })
    // Назва рядка з виробником теж вирішує: «…FAG» без коду — підшипник.
    expect(lineSourceOptions({ name: 'Підшипник FAG', sku: '713 6103 00' }, [gasket, bearing]).map(option => option.brand)).toEqual(['FAG'])
    // «RA-32127» (Alloid) — код JTC лише тоді, коли в JTC є саме цей номер; товар Alloid з цим номером знаходиться як і раніше.
    const rivet = { ...bearing, brand: 'ALLOID', number: 'RA-32127', name: 'Заклепка' }
    expect(lineSourceOptions({ name: 'Заклепка', sku: 'RA-32127' }, [rivet]).map(option => option.brand)).toEqual(['ALLOID'])
  })

  it('the table is the same in the program, on the server and on the main PC', () => {
    const body = (file: string) => { const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); return text.slice(text.indexOf('export const MAKER_CODES')) }
    const root = path.join(__dirname, '..', '..', '..', '..', '..')
    const web = body(path.join(__dirname, 'makerCodes.ts'))
    expect(web.length).toBeGreaterThan(1000)
    expect(body(path.join(root, 'server', 'src', 'services', 'supplierMakerCodes.ts'))).toBe(web)
    expect(body(path.join(root, 'apps', 'desktop', 'src', 'supplierCopy', 'makerCodes.ts'))).toBe(web)
    const rule = (file: string) => { const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); return text.slice(text.indexOf('const key = ')) }
    expect(rule(path.join(root, 'apps', 'desktop', 'src', 'supplierCopy', 'articleQuery.ts'))).toBe(rule(path.join(__dirname, 'articleQuery.ts')))
  })
})
