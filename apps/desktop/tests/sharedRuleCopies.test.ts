import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { MAKER_CODES as tillCodes } from '../src/supplierCopy/makerCodes'
import { articleQuery as tillQuery, brandMatches as tillBrand } from '../src/supplierCopy/articleQuery'
import { namedStock as tillStock } from '../src/supplierCopy/stockNames'

/**
 * 17.12.2026 (план власника, пункт 3 «одне правило — один файл», «Так роби»). Ці правила мусять працювати однаково
 * на касі (без інтернету), у вебі й на сервері. Окремий спільний пакет не підключено до збірок каси й сервера (Vercel,
 * Electron), тому копії лишаються в кожній частині, а цей сторож не пропустить зміну лише однієї копії: правиш одну —
 * виправ і дві інші, інакше перевірки GitHub червоні.
 */
const QUERIES = [
  'FG 713 6103 00', 'ASH 44-13020', 'MF W 712/75', 'LK 123 456', 'OX 123/1D', 'ман W79', 'mann w79', 'W 67/80', 'w67/80',
  'Bosch 0 986 452 041', 'SACHS 317 428', 'RE-BJ-2832', 'RA-32127', 'HU 816 x', 'K2 5906534006271', 'Corteco12011455',
  'фільтр масляний', 'колодки', '1102-1306010', '245-1303094', 'VO-H7 (40)', 'ELRING 11044-VK500', '  ', '', 'а',
]
const BRANDS = ['FAG', 'Fag', 'MANN-FILTER', 'MANN', 'Victor Reinz', 'ASHIKA', 'INA', 'BOSCH', null, '']

describe('rule copies stay identical on the till, web and server', () => {
  // Копії вебу й сервера — поза коренем TypeScript каси, тому вантажимо їх під час прогону (типи — у їхніх власних перевірках).
  const load = (relative: string): Promise<any> => import(/* @vite-ignore */ fileURLToPath(new URL(relative, import.meta.url)))
  let webCodes: any, webQuery: any, webBrand: any, serverCodes: any, serverQuery: any, serverBrand: any, serverStock: any
  beforeAll(async () => {
    ;({ MAKER_CODES: webCodes } = await load('../../web/src/features/orders/makerCodes.ts'))
    ;({ articleQuery: webQuery, brandMatches: webBrand } = await load('../../web/src/features/orders/articleQuery.ts'))
    ;({ MAKER_CODES: serverCodes } = await load('../../../server/src/services/supplierMakerCodes.ts'))
    ;({ articleQuery: serverQuery, brandMatches: serverBrand } = await load('../../../server/src/services/supplierArticleQuery.ts'))
    ;({ namedStock: serverStock } = await load('../../../server/src/services/supplierStockNames.ts'))
  })
  it('maker codes table', () => {
    expect(webCodes).toEqual(tillCodes)
    expect(serverCodes).toEqual(tillCodes)
    expect(Object.keys(tillCodes).length).toBeGreaterThan(200)
  })

  it('article query and brand matching give the same answer', () => {
    for (const query of QUERIES) {
      const till = tillQuery(query)
      expect(webQuery(query), query).toEqual(till)
      expect(serverQuery(query), query).toEqual(till)
      for (const brand of BRANDS) {
        expect(webBrand(brand, till.brands ?? []), query + ' / ' + brand).toBe(tillBrand(brand, till.brands ?? []))
        expect(serverBrand(brand, till.brands ?? []), query + ' / ' + brand).toBe(tillBrand(brand, till.brands ?? []))
      }
    }
  })

  it('warehouse names', () => {
    const lookup = (code: string) => ({ 'K1': { name: 'Київ 1', city: 'Київ', days_to_ship: 0, is_active: true },
      'DNP2': { name: 'Дніпро 2', city: 'Дніпро', days_to_ship: 1, is_active: true },
      'OFF': { name: 'Закритий', city: null, days_to_ship: null, is_active: false } } as Record<string, any>)[code]
    for (const stock of [[{ w: 'K1', q: 3 }, { w: 'DNP2', q: 6 }], [{ w: 'КИЕВ1', q: 2 }, { w: 'K1', q: 1 }], [{ w: 'OFF', q: 4 }], []]) {
      expect(serverStock(stock, lookup), JSON.stringify(stock)).toEqual(tillStock(stock, lookup))
    }
  })
})
