import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { SupplierOffer } from './SupplierOfferSuggestions'
import { BOUGHT_MAX_PRODUCTS, SUPPLY_MAX_PRODUCTS, availableNow, availableText, boughtByProduct, boughtText, supplyItems, supplyNumber, type BoughtRow } from './productSupply'
import { orderItemsToAsk } from './useOrderItemSupply'
import { siteOrderSupplyItems } from '../site/SiteOrderItemLine'

const offer = (supplier: string, number: string, qty: number, buy: number, brand = 'MANNs'): SupplierOffer => ({
  supplier, supplier_id: null, external_id: supplier + number, number, brand, name: 'Фільтр масляний s', image_url: null,
  retail_price: buy + 1000, purchase_price: buy, total_qty: qty, product_id: null,
  stock: qty > 0 ? [{ warehouse: 'Київs', city: null, qty, days_to_ship: 1 }] : [],
})
const bought = (supplier: string, price: number, at: string, product = 'p1'): BoughtRow =>
  ({ product_id: product, supplier_id: supplier, supplier_name: supplier, purchase_price: price, received_at: at })

describe('звідки товар позиції замовлення', () => {
  it('товари замовлення — без повторів і без позицій поза каталогом', () => {
    expect(supplyItems([
      { product_id: 'p1', name: 'Фільтр s', sku: 'W79s' }, { product_id: 'p1', name: 'Фільтр s', sku: 'W79s' },
      { product_id: null, name: 'Шини сайту' }, { product_id: ' ', name: 'x' }, { product_id: 'p2', name: 'Колодки s' },
    ])).toEqual([{ product_id: 'p1', name: 'Фільтр s', sku: 'W79s' }, { product_id: 'p2', name: 'Колодки s', sku: null }])
    const many = Array.from({ length: 100 }, (_, index) => ({ product_id: 'p' + index, name: 's' }))
    expect(supplyItems(many)).toHaveLength(SUPPLY_MAX_PRODUCTS)
    expect(supplyItems(many, BOUGHT_MAX_PRODUCTS)).toHaveLength(BOUGHT_MAX_PRODUCTS)
  })

  it('за внутрішнім кодом з етикетки постачальників не питаємо', () => {
    expect(supplyNumber('W79s')).toBe('W79s')
    expect(supplyNumber(' GDB 1330s ')).toBe('GDB 1330s')
    expect(supplyNumber('77268')).toBe('')
    expect(supplyNumber('AUTO-123s')).toBe('')
    expect(supplyNumber('s1')).toBe('')
    expect(supplyNumber(null)).toBe('')
  })

  it('«купували»: постачальник і дата, закупка — лише тому, кому дозволено', () => {
    const rows = [bought('Омегаs', 2550, '2026-12-01T10:00:00Z'), bought('GPLs', 0, '2026-11-01T10:00:00Z')]
    const hidden = boughtText(rows, false)
    expect(hidden).toContain('Омегаs')
    expect(hidden).toContain('GPLs')
    expect(hidden).not.toContain('закупка')
    const shown = boughtText(rows, true)
    expect(shown).toContain('Омегаs')
    expect(shown.split(';')[0]).toContain('закупка')
    // Нульова закупка — не ціна: не показуємо.
    expect(shown.split(';')[1]).not.toContain('закупка')
    expect(boughtByProduct([...rows, bought('Омегаs', 100, '2026-10-01T10:00:00Z', 'p2')]).get('p1')).toHaveLength(2)
  })

  it('«зараз є»: лише той самий номер із залишком, один пункт на постачальника', () => {
    const offers = [offer('Омегаs', 'W79s', 5, 2400), offer('Омегаs', 'W 79 s', 9, 2600), offer('GPLs', 'W79s', 0, 2000), offer('Автотехніксs', 'W80s', 3, 1000)]
    const options = availableNow({ name: 'Фільтр масляний MANNs W79s', sku: 'W79s' }, offers)
    expect(options.map(option => option.supplier)).toEqual(['Омегаs'])
    expect(availableText(options, false)).toBe('Омегаs 5 шт')
    expect(availableText(options, true)).toContain('закупка')
    expect(availableNow({ name: 'Фільтр', sku: '77268' }, offers)).toEqual([])
  })

  it('картка замовлення питає постачальників лише про позиції, що ще чекають товар', () => {
    const items = [
      { product_id: 'p1', name: 'a', sku: 'W79s', item_status: 'pending' }, { product_id: 'p2', name: 'b', sku: 'W80s', item_status: 'arrived' },
      { product_id: null, name: 'c', sku: 'W81s', item_status: 'ordered' }, { product_id: 'p4', name: 'd', sku: 'W82s', item_status: 'ordered' },
    ]
    expect(orderItemsToAsk({ status: 'in_progress', items }).map(item => item.product_id)).toEqual(['p1', 'p4'])
    for (const status of ['completed', 'canceled', 'archived']) expect(orderItemsToAsk({ status, items })).toEqual([])
    expect(orderItemsToAsk(null)).toEqual([])
  })

  it('замовлення сайту: питаємо лише про товари каталогу програми', () => {
    const id = '7115e34d-f86f-417c-8e7c-5160e1490665'
    expect(siteOrderSupplyItems([
      { program_product_id: id, title: 'Акумулятор s', qty: 1, price: 100 },
      { program_product_id: null, product_id: '89197', title: 'Шини сайту s', qty: 4, price: 100 },
    ])).toEqual([{ product_id: id, name: 'Акумулятор s' }])
    expect(siteOrderSupplyItems(null)).toEqual([])
  })

  it('назва товару відкриває картку — і в замовленні сайту, і в замовленні програми', () => {
    const read = (file: string) => readFileSync(path.join(__dirname, file), 'utf8')
    const site = read('../site/SiteOrderItemLine.tsx')
    expect(site).toContain('to={`/products/${item.program_product_id}`}')
    expect(site).toContain('<ProductSupplyNote')
    expect(read('../site/SiteOrdersTab.tsx')).toContain('<SiteOrderItemLine item={item} supply={supply} />')
    const card = read('OrderDetailPage.tsx')
    expect(card).toContain('to={`/products/${item.product_id}`}')
    expect(card).toContain('<ProductSupplyNote supply={itemSupply.get(item.product_id)}')
    // Лише читання: екран не пише в базу, а питає касу про проведені накладні.
    expect(read('useProductSupply.ts')).toContain('purchases?.productSuppliers')
  })
})
