import { describe, expect, it } from 'vitest'
import { COMPACT_ROWS, plainLineName } from './OrderSearchCompact'
import { plainFromOffer } from './useArticleNames'

// 30.11.2026 (власник: «вбив W79 — знизу фільтр Логан по MANN, по WIX, по MAHLE… не треба складів, лише основні
// крос-номери; замовляти можемо де завгодно»).
describe('the short list under an article on the phone', () => {
  it('a line name is the name, the maker and the number, each once', () => {
    expect(plainLineName({ name: 'Фільтр оливний RENAULT LOGAN s', brand: 'MAHLE', code: 'OC 976' })).toBe('Фільтр оливний RENAULT LOGAN s MAHLE OC 976')
    expect(plainLineName({ name: 'Фільтр масляний MANN W712/95', brand: 'MANN', code: 'W712/95' })).toBe('Фільтр масляний MANN W712/95')
    expect(plainLineName({ name: 'Фільтр оливи (вир-во WIX) wl 7168', brand: 'WIX', code: 'WL7168' })).toBe('Фільтр оливи (вир-во WIX) wl 7168')
    expect(plainLineName({ name: '', brand: 'HENGST', code: 'H 14 W' })).toBe('HENGST H 14 W')
    expect(plainLineName({ name: 'x'.repeat(400), brand: '', code: '' })).toHaveLength(300)
  })

  it('a supplier row becomes a plain line: no supplier, no warehouse, no purchase price', () => {
    const line = plainFromOffer({ offer: { supplier: 'Омега', supplier_id: 'sup-1', external_id: '1', number: 'OC 976', brand: 'MAHLE', name: 'Фільтр оливний LOGAN s', image_url: null,
      retail_price: 28500, purchase_price: 20000, total_qty: 4, product_id: null, stock: [{ warehouse: 'Київ 6', city: 'Київ', qty: 4, days_to_ship: 2 }] }, warehouse: null })
    expect(line).toEqual({ name: 'Фільтр оливний LOGAN s MAHLE OC 976', sku: 'OC 976', price: 28500 })
    expect(JSON.stringify(line)).not.toMatch(/Омега|Київ|20000|sup-1/)
    expect(COMPACT_ROWS).toBe(8)
  })
})
