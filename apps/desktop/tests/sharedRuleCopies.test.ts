import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { MAKER_CODES as tillCodes } from '../src/supplierCopy/makerCodes'
import { articleQuery as tillQuery, brandMatches as tillBrand } from '../src/supplierCopy/articleQuery'
import { namedStock as tillStock } from '../src/supplierCopy/stockNames'
import { CATALOG_LANGUAGE_GROUPS } from '../src/lib/catalogLanguageSearch'
import { saleNumberEnding, saleSearchAlternatives, saleSearchText } from '../src/repositories/pos/saleSearchText'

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

  // 26.12.2026: пошук чека на касі й у вебі без каси має давати той самий список.
  it('receipt search words and the two-language vocabulary', async () => {
    const server = await load('../../../server/src/lib/saleSearchText.ts')
    expect((await load('../../../server/src/lib/catalogLanguageSearch.ts')).CATALOG_LANGUAGE_GROUPS).toEqual(CATALOG_LANGUAGE_GROUPS)
    for (const query of [...QUERIES, '067 123 45 67', '+38 (067) 123-45-67', '80671234567', '067 123', 'Петренко Іван', '#20261226-0005', '№ 0005', 'масло 5', 'фильтр масляный', 'W75/3', 'ґрати Ювілейні', 'VIN-LEGACY']) {
      expect(server.saleSearchText(query), query).toBe(saleSearchText(query))
      expect(server.saleSearchAlternatives(query), query).toEqual(saleSearchAlternatives(query))
      expect(server.saleNumberEnding(query), query).toBe(saleNumberEnding(query))
    }
  })

  // 22.12.2026 (слово власника «рахуємо за однією сіткою»): правило ціни за сіткою — один текст у трьох частинах.
  it('the price grid rule is one text on the till, web and server and gives the agreed prices', async () => {
    const { readFileSync } = await import('node:fs')
    const text = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
    const till = text('../src/repositories/supply/gridRetail.ts')
    expect(text('../../web/src/lib/gridRetail.ts')).toBe(till)
    expect(text('../../../server/src/lib/gridRetail.ts')).toBe(till)
    const { gridRetailPrice } = await import('../src/repositories/supply/gridRetail')
    const settings = { markup_rules: [{ minPrice: 0, maxPrice: 50_000, markupPct: 50 }, { minPrice: 50_000, maxPrice: 1_000_000, markupPct: 25 }],
      category_markups: [{ category_id: 'oil', markup_pct: 20 }], price_rounding_enabled: true, price_rounding_step: 1000 }
    expect(gridRetailPrice(10_000, null, settings)).toBe(15_000)        // 100 грн +50% = 150
    expect(gridRetailPrice(10_570, null, settings)).toBe(16_000)        // 158,55 → вгору до 10 грн
    expect(gridRetailPrice(10_570, 'oil', settings)).toBe(13_000)       // націнка категорії 20%: 126,84 → 130
    expect(gridRetailPrice(60_000, null, settings)).toBe(75_000)
    expect(gridRetailPrice(2_000_000, null, settings)).toBe(2_600_000)  // поза сіткою — +30%
    expect(gridRetailPrice(10_570, null, {})).toBe(14_000)              // без налаштувань: +30%, крок 5 грн → 137,41 → 140
    expect(gridRetailPrice(10_570, null, { ...settings, price_rounding_step: 100 })).toBe(16_000) // крок менший за 5 грн не діє
    expect(gridRetailPrice(0, null, settings)).toBe(0)
  })
})
