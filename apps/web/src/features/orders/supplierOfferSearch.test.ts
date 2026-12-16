import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Product } from '@/types/product'
import { clearLineSourceCache, loadLineSources } from './orderLineSources'
import { searchTableStatus } from './useSupplierAnswers'
import type { SupplierOffer } from './SupplierOfferSuggestions'
import { copyLabel, copyNote, copySuffix, copyTime, dispatchNote, offersCopyAt, quoteStamp, readSupplierSearch } from './supplierOfferSearch'

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const offer = (over: Partial<SupplierOffer> = {}): SupplierOffer => ({ supplier: 'Автотехнікс', supplier_id: 'sup-auto', external_id: 'a1', number: 'W 79s', brand: 'MANN-FILTER',
  name: 'Фільтр масляний s', image_url: null, retail_price: 31500, total_qty: 5, product_id: null, stock: [{ warehouse: 'Київ', city: 'Київ', qty: 5, days_to_ship: 1 }], ...over })
// Час — за годинником ПК: тест не залежить від поясу раннера.
const at = new Date(2026, 11, 4, 10, 5).toISOString()

// 04.12.2026 (власник: «номенклатура має підтягуватись без інтернету із завантаженого прайса Автотехнікса» — «Так, роби»).
describe('supplier goods from the price copy of the main PC', () => {
  it('an answer of the server carries no mark; an answer from the copy marks itself and every good in it', () => {
    expect(readSupplierSearch({ data: [offer()] })).toEqual({ offers: [offer()], copyAt: null })
    const copied = readSupplierSearch({ data: [offer(), offer({ external_id: 'o1', supplier: 'Омега' })], copy: { at } })
    expect(copied.copyAt).toBe(at)
    expect(copied.offers.map(item => item.copy_at)).toEqual([at, at])
    expect(offersCopyAt(copied.offers)).toBe(at)
    expect(offersCopyAt([offer()])).toBeNull()
    // Копія без зрозумілого часу — усе одно копія; зіпсована відповідь — порожньо, а не помилка.
    expect(readSupplierSearch({ data: [offer()], copy: { at: 'not a time s' } })).toMatchObject({ copyAt: '' })
    expect(readSupplierSearch({ data: [], copy: {} }).copyAt).toBe('')
    for (const broken of [null, undefined, 'text s', {}, { data: 'x' }, { data: null, copy: null }]) expect(readSupplierSearch(broken)).toEqual({ offers: [], copyAt: null })
  })

  // 07.12.2026 (пакет 181): головний ПК сам спитав Автотехнікс — такий товар свіжий, позначки копії на ньому немає.
  it('a good the main PC just asked the supplier for carries no copy mark', () => {
    const mixed = readSupplierSearch({ data: [offer({ external_id: 'o1', supplier: 'Омега' }), offer({ live: true })], copy: { at } })
    expect(mixed.copyAt).toBeNull()
    expect(offersCopyAt(mixed.offers)).toBeNull()
    expect(mixed.offers.map(item => item.copy_at)).toEqual([at, undefined])
    expect(copySuffix(mixed.offers[1])).toBe('')
    const other = new Date(Date.parse(at) - 86400_000).toISOString()
    expect(readSupplierSearch({ data: [offer({ updated_at: other })], copy: { at } }).offers[0].copy_at).toBe(other)
    const distinct = readSupplierSearch({ data:[offer({ updated_at: other }),offer({ updated_at: at })], copy:{ at } })
    expect(distinct.copyAt).toBeNull()
    expect(distinct.offers.map(item => quoteStamp(item.copy_at))).toEqual(['Копія 03.12 10:05','Копія 04.12 10:05'])
    expect(quoteStamp('1970-01-01T00:00:00.000Z')).toBe('Копія')
    expect(quoteStamp('not a time s')).toBe('Копія')
    expect(dispatchNote(1,at)).toBe('')
    expect(dispatchNote(0)).toBe('Відправка сьогодні')
    expect(dispatchNote(2)).toBe('До відправки 2 дн.')
    for(const value of [-1,100,NaN,0.5,null]) expect(dispatchNote(value)).toBe('')
  })

  it('says plainly that it is a copy and of what time', () => {
    expect(copyTime(at)).toBe('04.12 10:05')
    expect(copyTime('')).toBe('')
    expect(copyTime('not a time s')).toBe('')
    expect(copyLabel(at)).toBe('копія прайсів від 04.12 10:05')
    expect(copyLabel('')).toBe('копія прайсів')
    expect(copyNote(at)).toBe('Локальні прайси · копія прайсів від 04.12 10:05. Звірте ціни й залишки перед замовленням.')
    expect(copySuffix(offer())).toBe('')
    expect(copySuffix(offer({ copy_at: at }))).toBe(' (копія прайсів від 04.12 10:05)')
  })

  it('the search table gets the mark together with the rest of the state', () => {
    const answers = { direct: [], crosses: null, loading: false, offline: false, pending: false, copyAt: at }
    expect(searchTableStatus(answers, true)).toEqual({ loading: false, offline: false, pending: false, article: true, copyAt: at })
    expect(searchTableStatus({ ...answers, copyAt: null, offline: true }, false)).toEqual({ loading: false, offline: true, pending: false, article: false, copyAt: null })
    expect(searchTableStatus({ ...answers, crossesFailed: true }, true).crossesFailed).toBe(true)
    expect(searchTableStatus({ ...answers, offline: true, crossesFailed: true }, true).crossesFailed).toBeUndefined()
  })

  it('the «Where to get» list does not keep an answer from the copy: when the connection is back the list is fresh', async () => {
    clearLineSourceCache()
    let calls = 0, copied = true
    const deps = { searchOffers: async () => { calls++; return [offer(copied ? { copy_at: at } : {})] }, searchOurs: async () => [] as Product[], now: () => 1_000 }
    expect((await loadLineSources('W79s', deps)).offers[0].copy_at).toBe(at)
    copied = false
    // Той самий номер за мить — сервер питаємо знову, і свіжа відповідь уже тримається п'ять хвилин.
    expect((await loadLineSources('W79s', deps)).offers[0].copy_at).toBeUndefined()
    await loadLineSources('W79s', deps)
    expect(calls).toBe(2)
    clearLineSourceCache()
  })

  it('every place of the order form that searches suppliers by number goes through one function', () => {
    for (const file of ['./useSupplierAnswers.ts', './useArticleNames.ts', './OrderLineSourcePicker.tsx']) {
      const text = read(file)
      expect(text, file).toContain('searchSupplierOffers(')
      expect(text, file).not.toContain("'/api/v1/supplier-offers/search?q='")
    }
    const table = read('./OrderSearchTable.tsx')
    expect(table).toContain('data-search-copy>{copyNote(status.copyAt)}')
    expect(read('./OrderFormPage.tsx')).toContain('status={searchTableStatus(supplierAnswers, isArticleQuery(search, looksLikeArticle))}')
    expect(read('./OrderLineSourcePicker.tsx')).toContain('data-order-line-source-copy>{copyLabel(copyAt)}')
  })
})
