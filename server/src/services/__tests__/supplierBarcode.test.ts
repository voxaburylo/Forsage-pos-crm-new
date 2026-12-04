import { describe, expect, it, vi } from 'vitest'
vi.mock('../../db/pg.js', () => ({ pool: { query: vi.fn() } }))
import { articlesByBarcode, factoryBarcode } from '../supplierBarcode.js'

// 04.12.2026: «Підвʼяжи штрихкоди до товарів… збирати замовлення за штрихкодами».
describe('factory barcode → supplier article', () => {
  it('accepts 8–14 digits with spaces or dashes the scanner or a person added; anything else is not a factory code', () => {
    expect(factoryBarcode('4006633 107412')).toBe('4006633107412')
    expect(factoryBarcode('4006-6331-0741-2')).toBe('4006633107412')
    expect(factoryBarcode('12345678')).toBe('12345678')
    expect(factoryBarcode('1234567')).toBeNull()
    expect(factoryBarcode('123456789012345')).toBeNull()
    // Артикул із літерою «s» — не штрихкод (правило CLAUDE.md про зворотні слеші й «s» у даних).
    expect(factoryBarcode('W 79 s')).toBeNull()
    expect(factoryBarcode(null)).toBeNull()
  })

  it('does not query the base for a non-barcode', async () => {
    let calls = 0
    expect(await articlesByBarcode('t', 'OC 90', async () => { calls++; return { rows: [] } })).toBeNull()
    expect(calls).toBe(0)
  })

  it('returns the articles of every supplier that knows the code, once per number and brand, and the cards linked by number and brand', async () => {
    const queries: Array<{ text: string; values: unknown[] }> = []
    const answer = await articlesByBarcode('t', '4006633107412', async (text, values) => {
      queries.push({ text, values })
      if (queries.length === 1) return { rows: [
        { number: 'W 79', number_code: 'W79', brand: 'MANN-FILTER', name: 'Фільтр масляний', product_id: null, supplier: 'Омега' },
        { number: 'W79', number_code: 'W79', brand: 'MANN', name: 'Фільтр масляний W79', product_id: 'card-1', supplier: 'Автотехнікс' },
      ] }
      return { rows: [
        { number_code: 'W79', brand: 'MANN-FILTER', product_id: 'card-2' },
        // Той самий номер іншого виробника — інший товар, картку не беремо.
        { number_code: 'W79', brand: 'BOSCH', product_id: 'card-3' },
        { number_code: 'W79', brand: null, product_id: 'card-4' },
      ] }
    })
    expect(queries[0].values).toEqual(['t', '4006633107412'])
    // Пошук іде тим самим виразом, що й триграмний індекс, і з точною перевіркою штрихкоду.
    expect(queries[0].text).toContain("COALESCE(o.custom_barcode, o.barcode, '')) LIKE '%' || $2 || '%'")
    expect(queries[0].text).toContain('COALESCE(o.custom_barcode, o.barcode) = $2')
    expect(queries[1].values).toEqual(['t', ['W79']])
    expect(answer?.articles.map(article => [article.number_code, article.brand, article.supplier])).toEqual([['W79', 'MANN-FILTER', 'Омега'], ['W79', 'MANN', 'Автотехнікс']])
    expect(answer?.product_ids.sort()).toEqual(['card-1', 'card-2', 'card-4'])
  })

  it('an unknown code answers with nothing and asks the base once', async () => {
    let calls = 0
    const answer = await articlesByBarcode('t', '5906534021649', async () => { calls++; return { rows: [] } })
    expect(answer).toEqual({ barcode: '5906534021649', articles: [], product_ids: [] })
    expect(calls).toBe(1)
  })
})
