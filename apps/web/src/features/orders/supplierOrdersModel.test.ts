import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { RestockRow } from '@/features/autoPurchase/restockModel'
import { buildSupplierBuckets, defaultQty, letterHtml, letterSheetRows, letterText, NO_SUPPLIER_KEY, orderedItemIds, readQty, type ClientLine } from './supplierOrdersModel'

// 29.11.2026, слово власника: «замовлення треба сортувати по постачальниках, щоб я знав, у кого що замовляти,
// і щоб зручно було відправляти замовлення» (план замовлень, пакет 7).
const client = (over: Partial<ClientLine>): ClientLine => ({
  item_id: 'i1', order_id: 'o1', order_number: 7, name: 'Фільтр масляний MANN W712/75', sku: 'W712/75', qty: 1,
  supplier_id: null, supplier_name: null, customer_name: 'Петро', ...over,
})
const stock = (over: Partial<RestockRow>): RestockRow => ({
  product_id: 'p9', sku: 'BKR6E', name: 'Свічка NGK BKR6E', qty_on_hand: 0, reorder_point: 0, sold_30: 4, sold_90: 9,
  purchase_price: 15000, suggest_qty: 4, supplier_id: 'vitol', supplier_name: 'Vitol', last_received_at: null, ...over,
})

describe('order to suppliers: one list per supplier', () => {
  it('client orders and low stock of one supplier land together; the same product is one row «clients + stock»', () => {
    const buckets = buildSupplierBuckets([
      client({ item_id: 'i1', supplier_id: 'vitol', supplier_name: 'Vitol', product_id: 'p1' }),
      client({ item_id: 'i2', order_id: 'o2', order_number: 8, supplier_id: 'vitol', supplier_name: 'Vitol', product_id: 'p1', qty: 2, customer_name: 'Іра' }),
      client({ item_id: 'i3', name: 'Колодки', sku: 'GDB1330', supplier_id: 'omega', supplier_name: 'Омега' }),
    ], [stock({ product_id: 'p1', sku: 'W712/75', name: 'Фільтр масляний MANN W712/75', suggest_qty: 3 }), stock({})])
    // Порядок — за абеткою (українська: кирилиця перед латиницею), «не вказано» — у кінці.
    expect(buckets.map(bucket => bucket.title)).toEqual(['Омега', 'Vitol'])
    const vitol = buckets.find(bucket => bucket.key === 'vitol')!
    expect(vitol.rows.map(row => [row.name, row.client_qty, row.stock_qty])).toEqual([['Фільтр масляний MANN W712/75', 3, 3], ['Свічка NGK BKR6E', 0, 4]])
    expect(vitol.rows[0].refs.map(ref => ref.order_number)).toEqual([7, 8])
    expect(defaultQty(vitol.rows[0])).toBe(6)
  })

  it('no supplier on the order line → the supplier of the last delivery, marked; never delivered → «not set», choosable', () => {
    const lines = [client({ item_id: 'a', product_id: 'p1', last_supplier_id: 'vitol', last_supplier_name: 'Vitol' }), client({ item_id: 'b', name: 'Щітка', sku: null, product_id: 'p2' })]
    const buckets = buildSupplierBuckets(lines, [])
    expect(buckets.map(bucket => bucket.key)).toEqual(['vitol', NO_SUPPLIER_KEY])
    expect(buckets[0].rows[0].guessed).toBe(true)
    const chosen = buildSupplierBuckets(lines, [], new Map([['p:p2', 'omega']]), new Map([['omega', 'Омега']]))
    expect(chosen.map(bucket => bucket.title)).toEqual(['Омега', 'Vitol'])
  })

  it('the letter has article, name and quantity only; 0 drops a row; no prices, clients or phones', () => {
    const [bucket] = buildSupplierBuckets([client({ supplier_id: 'vitol', supplier_name: 'Vitol', product_id: 'p1' })], [stock({})])
    const edits = new Map([['p:p9', 0]])
    expect(letterText(bucket, edits)).toBe('Замовлення від Форсаж:\n1. W712/75 — Фільтр масляний MANN W712/75 × 1')
    expect(letterSheetRows(bucket, new Map())).toEqual([
      { '№': 1, 'Артикул': 'W712/75', 'Назва': 'Фільтр масляний MANN W712/75', 'Кількість': 1 },
      { '№': 2, 'Артикул': 'BKR6E', 'Назва': 'Свічка NGK BKR6E', 'Кількість': 4 },
    ])
    const html = letterHtml(bucket, new Map(), 'Форсаж', new Date(2026, 10, 29))
    expect(html).toContain('Постачальник: <b>Vitol</b> · 29.11.2026')
    expect(html).not.toMatch(/Петро|150|грн/)
    expect(orderedItemIds(bucket, edits)).toEqual(['i1'])
    expect(orderedItemIds(bucket, new Map([['p:p1', 0]]))).toEqual([])
  })

  // 22.12.2026 (QA Є5): зменшена кількість у листі відмічає лише ті замовлення, яким її вистачає.
  it('marks only the customer lines the ordered quantity covers', () => {
    const [bucket] = buildSupplierBuckets([
      client({ supplier_id: 'vitol', supplier_name: 'Vitol', product_id: 'p1', item_id: 'a', qty: 2 }),
      client({ supplier_id: 'vitol', supplier_name: 'Vitol', product_id: 'p1', item_id: 'b', order_id: 'o2', qty: 1 }),
    ], [])
    expect(orderedItemIds(bucket, new Map())).toEqual(['a', 'b'])
    expect(orderedItemIds(bucket, new Map([['p:p1', 2]]))).toEqual(['a'])
    expect(orderedItemIds(bucket, new Map([['p:p1', 1]]))).toEqual(['b'])
    expect(orderedItemIds(bucket, new Map([['p:p1', 5]]))).toEqual(['a', 'b'])
  })

  it('reads quantities like a person types them', () => {
    expect(readQty('2,5')).toBe(2.5)
    expect(readQty('')).toBe(0)
    expect(readQty('abc')).toBe(0)
  })

  it('wiring: the page joins client orders and «what runs out», with Excel, PDF, print and «ordered»', () => {
    const page = readFileSync(new URL('./SupplierOrderPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('Promise.allSettled([read(), purchaseApi.restockNeeds()])')
    for (const label of ['>Скопіювати<', '>Excel<', '>PDF<', '>Друк<', 'Замовлено (']) expect(page).toContain(label)
    // 05.12.2026: не окремий пункт меню, а вкладка «Замовлень».
    expect(readFileSync(new URL('../../components/SubNavTabs.tsx', import.meta.url), 'utf8')).toContain("{ to: '/supplier-order', label: 'Замовити постачальникам'")
    expect(readFileSync(new URL('../../components/Sidebar.tsx', import.meta.url), 'utf8')).not.toContain("to: '/supplier-order'")
  })
})
