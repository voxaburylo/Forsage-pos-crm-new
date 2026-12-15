import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Product } from '@/types/product'
import { ProductSummary, marginText, stockParts } from './ProductSummary'

// 09.12.2026 (власник: «у картці товару навести порядок, вирівняти, зручно й приємно»): головне — одразу під назвою.
const product = (patch: Partial<Product> = {}): Product => ({
  id: 'p1', name: 'Фільтр масляний MANN W 67/1', sku: 'W67/1', barcode: '4011558738500', brand_id: null, category_id: null,
  unit: 'шт', purchase_price: 26000, retail_price: 36500, qty_on_hand: 3, qty_available: 2, qty_reserved: 1, reorder_point: 2,
  notes: null, is_active: true, is_service: false, storage_bin: 'B-12', is_favorite: false, photo_url: null,
  created_at: '2026-12-09', updated_at: '2026-12-09', ...patch,
} as Product)

describe('the main block at the top of the product card', () => {
  it('stock in one line: available first; shelf, reserve and minimum only when they say something', () => {
    expect(stockParts(product())).toEqual(['Доступно 2 шт', 'на полиці 3 шт', 'у резерві 1 шт', 'мінімум 2 шт'])
    expect(stockParts(product({ qty_available: 3, qty_reserved: 0, reorder_point: 0 }))).toEqual(['Доступно 3 шт'])
    expect(stockParts(product({ qty_available: undefined, qty_reserved: undefined, qty_on_hand: 1.125, unit: 'л' }))).toEqual(['Доступно 1.125 л', 'мінімум 2 л'])
  })

  it('distinguishes fully reserved stock and over-reserved stock even when only shelf and reserves arrived', () => {
    const card = (reserved: number) => renderToStaticMarkup(<ProductSummary canSeeMargin
      product={product({ qty_available: undefined, qty_reserved: reserved, retail_price: 24500 })} />)
    expect(card(3)).toContain('Усе в резерві')
    expect(card(3)).toContain('Доступно 0 шт')
    expect(card(4)).toContain('Бракує для резервів')
    expect(card(4)).toContain('Доступно -1 шт')
    expect(card(4)).toContain('text-red-700')
  })

  it('margin is the same as the old «Маржа» block and is hidden without a purchase price', () => {
    expect(marginText(product())).toBe('маржа 105.00 ₴ (29%)')
    expect(marginText(product({ purchase_price: 0 }))).toBeNull()
  })

  it('shows stock, price, purchase, margin and storage bin together with the action buttons', () => {
    const html = renderToStaticMarkup(<ProductSummary product={product()} canSeeMargin actions={<button type="button">📌 Резерв</button>} />)
    for (const text of ['Мало', 'Доступно 2 шт', 'у резерві 1 шт', '365.00 ₴', 'закупка 260.00 ₴', 'маржа 105.00 ₴ (29%)', 'B-12', '📌 Резерв']) {
      expect(html, text).toContain(text)
    }
    expect(html.indexOf('Доступно 2 шт')).toBeLessThan(html.indexOf('365.00 ₴'))
  })

  it('without the right to see purchase prices: no purchase price and no margin; an inactive card is marked', () => {
    const html = renderToStaticMarkup(<ProductSummary product={product({ is_active: false })} canSeeMargin={false} />)
    expect(html).toContain('365.00 ₴')
    expect(html).not.toContain('закупка')
    expect(html).not.toContain('маржа')
    expect(html).toContain('🚫 Неактивний')
    expect(renderToStaticMarkup(<ProductSummary product={product({ qty_available: 0, qty_on_hand: 0, qty_reserved: 0 })} canSeeMargin />)).toContain('Нема')
  })
})
