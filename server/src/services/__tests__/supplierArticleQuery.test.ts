import { beforeEach, describe, expect, it, vi } from 'vitest'
const query = vi.hoisted(() => vi.fn())
vi.mock('../../db/pg.js', () => ({ pool: { query } }))
import { articleQuery, brandMatches } from '../supplierArticleQuery.js'
import { searchOffers } from '../supplierApiService.js'

// 30.11.2026 (власник: «вбиваємо артикул CTR або ман-фільтр W79 — і з бази підтягується назва»).
describe('a pasted article with the maker’s name still finds the part', () => {
  it('tries the whole query, then only the words with digits, then the longest of them', () => {
    expect(articleQuery('W79')).toEqual({ needles: ['W79'], brands: [] })
    expect(articleQuery('man W79').needles).toEqual(['MANW79', 'W79'])
    expect(articleQuery('MANN-FILTER W 79')).toEqual({ needles: ['MANNFILTERW79', 'W79'], brands: ['MANNFILTER'] })
    expect(articleQuery('фільтр ман W79')).toEqual({ needles: ['ФІЛЬТРМАНW79', 'W79', 'МАНW79'], brands: ['ФІЛЬТР', 'МАН'] })
    expect(articleQuery('CTR CBKK-10').needles).toEqual(['CTRCBKK10', 'CBKK10'])
    expect(articleQuery('bosch 0 986 452 041').needles).toEqual(['BOSCH0986452041', '0986452041'])
    expect(articleQuery(' 0 986 452 041 ').needles).toEqual(['0986452041'])
    expect(articleQuery('115 481').needles).toEqual(['115481'])
    expect(articleQuery('115 481 SACHS').needles).toEqual(['115481SACHS', '115481'])
    // Слова без цифр номером не вважаємо; надто короткі запити не шукаємо.
    expect(articleQuery('фільтр масляний').needles).toEqual([])
    expect(articleQuery('w7').needles).toEqual([])
    expect(articleQuery('').needles).toEqual([])
  })

  it('the maker word is a hint: «MAN» fits «MANN-FILTER», another maker does not', () => {
    expect(brandMatches('MANN-FILTER', ['MAN'])).toBe(true)
    expect(brandMatches('CTR', ['CTR'])).toBe(true)
    expect(brandMatches('BOSCH', ['MAN'])).toBe(false)
    // Виробника пишуть і кирилицею.
    expect(brandMatches('MANN-FILTER', ['МАН'])).toBe(true)
    expect(brandMatches('BOSCH', ['МАН'])).toBe(false)
    expect(brandMatches(null, ['MAN'])).toBe(false)
    expect(brandMatches('MANN-FILTER', [])).toBe(false)
  })

  describe('searchOffers', () => {
    beforeEach(() => query.mockReset())
    const offer = (brand: string) => ({ connection_id: 'c', supplier: 'Омега', supplier_id: null, external_id: brand, number: 'W79', brand,
      name: 'Фільтр оливний двигуна RENAULT LOGAN s', image_url: null, purchase_price: 10000, retail_price: 15000, stock: [], total_qty: 3, product_id: null, updated_at: '2026-11-30T10:00:00Z' })

    it('«man W79»: nothing under MANW79, then W79 is found, and the named maker goes first', async () => {
      // MANW79: точний збіг і «починається з» — порожньо; W79 (короткий — лише точний збіг) знаходить.
      // Перші два запити — чи підключено Автотехнікс (03.12.2026) і Еліт (06.12.2026) для живого пошуку; тут — ні.
      query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [offer('KNECHT'), offer('MANN-FILTER')] }).mockResolvedValueOnce({ rows: [] })
      const found = await searchOffers('t', 'man W79', false)
      expect(String(query.mock.calls[1][0])).toContain("provider = 'elit' AND enabled")
      expect(query.mock.calls[2][1]).toEqual(['t', 'MANW79'])
      expect(query.mock.calls[4][1]).toEqual(['t', 'W79'])
      // Обидва запити йдуть за індексом: точний збіг окремо, «починається з» — межами діапазону (не «АБО» на всю таблицю).
      expect(String(query.mock.calls[2][0])).toContain('AND NOT o.hidden AND o.number_code = $2')
      expect(String(query.mock.calls[2][0])).not.toContain('LIKE')
      expect(String(query.mock.calls[3][0])).toContain("o.number_code > $2 AND o.number_code < $2 || chr(1114111) AND o.number_code LIKE $2 || '%'")
      expect(found.map(row => row.brand)).toEqual(['MANN-FILTER', 'KNECHT'])
      expect(found[0].name).toBe('Фільтр оливний двигуна RENAULT LOGAN s')
    })

    it('a plain article asks the database once; words without digits ask nothing', async () => {
      // Запити: чи підключено Автотехнікс і Еліт (ні) → точний збіг → склади.
      query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [offer('MANN-FILTER')] }).mockResolvedValueOnce({ rows: [] })
      expect(await searchOffers('t', 'W79', false)).toHaveLength(1)
      expect(query).toHaveBeenCalledTimes(4)
      query.mockReset()
      expect(await searchOffers('t', 'фільтр масляний', false)).toEqual([])
      expect(query).not.toHaveBeenCalled()
    })
  })
})
