import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ourStockText, shortDate, stockText, supplierStockText } from './siteStock'

// 29.11.2026, власник (скрин «Сайт → Каталог»): «у товарах має бути зрозуміло, що за постачальник і на якому складі який залишок».
const offer = { kind: 'supplier' as const, qty: 19, supplier: 'Омега', days: 3, stock: [
  { warehouse: 'Київ 1', qty: 12, days: 3 }, { warehouse: 'Львів 2', qty: 3, days: null }, { warehouse: 'Харків 1', qty: 2, days: null },
  { warehouse: 'Одеса 1', qty: 1, days: null }, { warehouse: 'Житомир 1', qty: 1, days: null },
] }

describe('warehouses and stock in a site goods row', () => {
  it('supplier goods: warehouses with quantities, the rest counted, shortest shipping time', () => {
    expect(supplierStockText(offer)).toBe('Київ 1 — 12 · Львів 2 — 3 · Харків 1 — 2 · +2 скл. · від 3 дн.')
    expect(supplierStockText(offer, 99)).toContain('Житомир 1 — 1')
    expect(supplierStockText({ ...offer, stock: [], qty: 0 })).toBe('немає на складах постачальника')
    // Склади не прийшли, а загальний залишок є — показуємо його з назвою постачальника.
    expect(supplierStockText({ ...offer, stock: undefined, qty: 7 })).toBe('Омега: 7 шт')
    expect(supplierStockText({ ...offer, days: null, stock: [{ warehouse: 'ПЛТВ', qty: 2.5, days: null }] })).toBe('ПЛТВ — 2.50')
  })

  it('our goods: our stock and who the last receipt came from', () => {
    expect(ourStockText({ kind: 'ours', qty: 4, supplier: null, last_supplier: 'Vitol', last_received: '2026-11-20T10:00:00.000Z' })).toBe('Наш склад: 4 · прихід Vitol 20.11.26')
    expect(ourStockText({ kind: 'ours', qty: 0, supplier: null })).toBe('Наш склад: 0')
    expect(stockText({ kind: 'ours', qty: 1, supplier: null, last_received: '2026-11-02T08:00:00Z' })).toBe('Наш склад: 1 · прихід 02.11.26')
    expect(shortDate('bad')).toBe('')
  })

  it('wiring: a column on a PC, a line under the name on a phone, the sort choice goes to the server', () => {
    const tab = readFileSync(new URL('./SiteAllProductsTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain('<StockCell row={row} wrap className="lg:hidden" />')
    expect(tab).toContain('<StockCell row={row} className="hidden w-60 shrink-0 lg:block xl:w-80" />')
    expect(tab).toContain("sort: params.sort ?? 'name'")
    expect(tab).toContain('<option value="qty">більший залишок першим</option>')
  })
})
