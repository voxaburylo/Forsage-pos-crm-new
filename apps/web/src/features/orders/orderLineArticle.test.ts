import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { Product } from '@/types/product'
import { clearLineAnalogCache, loadLineAnalogs } from './orderLineAnalogs'
import { cardLineSku, makerNumberInName, supplierNumberOfLine } from './orderLineArticle'

// 05.12.2026, копія робочої бази: картка «Фильтр масляный Ланос, Лачетти Mann W712/75» має артикул 77268 (код з
// етикетки). Після Enter у рядку стояло «77268», і список «Де взяти» та аналоги питали постачальників за цим числом.
describe('the article of an order line for our card with an internal code', () => {
  it('takes the maker number that was searched when the card name carries it', () => {
    expect(cardLineSku({ sku: '77268', name: 'Фильтр масляный Ланос, Лачетти Mann W712/75' }, 'w712/75')).toBe('W712/75')
    expect(cardLineSku({ sku: '77268', name: 'Фильтр масляный s (Mann W712/75), Ланос' }, 'ман W 712/75')).toBe('W712/75')
    // Номер приклеєний до виробника — у рядок самі цифри.
    expect(cardLineSku({ sku: '87823', name: 'Сальник s коленвала Corteco12011455' }, '12011455')).toBe('12011455')
    // Літера окремо від цифр.
    expect(cardLineSku({ sku: 'AUTO-17', name: 'Фільтр s MANN W 79' }, 'W79')).toBe('W 79')
  })

  it('keeps the card article when it is a maker number, and the code when the card was found by a cross', () => {
    expect(cardLineSku({ sku: 'W712/75', name: 'Фільтр s' }, 'W712/75')).toBe('W712/75')
    expect(cardLineSku({ sku: 'OC90', name: 'Фільтр s KNECHT' }, 'W712/75')).toBe('OC90')
    // Знайдено за кросом: у назві шуканого номера немає — це інший товар, чужий номер йому не приписуємо.
    expect(cardLineSku({ sku: '16923', name: 'Фільтр масляний SCT SM 105 (ЛАНОС)(40)' }, 'W712/75')).toBe('16923')
    // Початок номера — не номер: «w67» не стає артикулом картки «W67/1».
    expect(cardLineSku({ sku: '77282', name: 'Фільтр масляний s MANN W67/1' }, 'w67')).toBe('77282')
    expect(cardLineSku({ sku: 'AUTO-5', name: 'Послуга s' }, '')).toBe('')
    expect(makerNumberInName('Фільтр s MANN W67/1', 'фільтр масляний')).toBe('')
  })

  it('never asks suppliers by the internal code of our card', async () => {
    expect(supplierNumberOfLine({ sku: ' 77268 ', product_id: 'p1' })).toBe('')
    expect(supplierNumberOfLine({ sku: 'AUTO-3', product_id: 'p1' })).toBe('')
    expect(supplierNumberOfLine({ sku: 'W712/75', product_id: 'p1' })).toBe('W712/75')
    // Рядок без картки: пʼять цифр можуть бути справжнім номером — питаємо.
    expect(supplierNumberOfLine({ sku: '77268', product_id: null })).toBe('77268')

    clearLineAnalogCache()
    const card = { id: 'a1', sku: '16923', name: 'Фільтр s SCT SM 105', retail_price: 13500, qty_on_hand: 3, is_service: false } as Product
    const deps = { crosses: vi.fn(async () => ({ query: '', crosses: [], pending: false })), cardAnalogs: vi.fn(async () => [card]), searchOurs: vi.fn(async () => []) }
    const data = await loadLineAnalogs({ sku: '77268', product_id: 'p1' }, deps)
    expect(deps.crosses).not.toHaveBeenCalled()
    expect(data).toMatchObject({ offline: false, pending: false })
    expect(data.analogs.map(analog => analog.oursId)).toEqual(['a1'])
    await loadLineAnalogs({ sku: '77268', product_id: null }, deps)
    expect(deps.crosses).toHaveBeenCalledWith('77268')
  })

  it('wiring: the form, the source list and the analog arrow use these rules', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    expect(read('./OrderFormPage.tsx')).toContain('sku: cardLineSku(p, search)')
    expect(read('./OrderLineSourcePicker.tsx')).toContain('const sku = supplierNumberOfLine(row)')
    expect(read('./OrderLineAnalogPicker.tsx')).toContain('const sku = supplierNumberOfLine(row)')
    expect(read('./orderLineAnalogs.ts')).toContain('const sku = supplierNumberOfLine(row)')
  })
})
