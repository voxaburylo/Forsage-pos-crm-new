import { describe, expect, it } from 'vitest'
import type { Product } from '@/types/product'
import type { CustomerOrderItem } from './orderApi'
import { differentArticle, refillQuery } from './orderLineRefill'
import { currentSourceKey, sourcePatch, warehouseCardPatch } from './orderLineSources'
import { savedOrderLine } from './savedOrderLine'

const line = {
  name: 'Втулка ZZ-900 (Омега)', sku: 'ZZ-900', supplier_id: 'omega', source_type: 'supplier' as const,
  buy_price: '281,15', sell_price: '397,25', name_manual: true, buy_manual: true, sell_manual: true,
}
const offer = { key: 'o', supplier: 'Омега', supplier_id: 'omega', warehouse: 'Київ', qty: 3, days: 2, buy: 33500, sell: 45000, brand: 'TESTBRAND' }
const card = { id: 'local', sku: line.sku, name: 'Назва з картки', purchase_price: 30300, retail_price: 42500 } as Product

describe('manual order line edits', () => {
  it.each(['ZZ-900', 'zz900', 'TESTBRAND ZZ-900', 'ZZ-900 TESTBRAND', 'ZZ 900'])('keeps the same number in the name (%s)', name => {
    expect(refillQuery({ ...line, name }, 'name', true)).toBeNull()
  })
  it('distinguishes formatting from choosing another part or filling an empty row', () => {
    expect(differentArticle('ZZ-900', ' zz 900 ')).toBe(false)
    expect(differentArticle('ZZ-900', 'ZZ-9001')).toBe(true)
    expect(refillQuery({ ...line, name: 'ZZ-9001' }, 'name', true)).toBe('ZZ-9001')
    expect(refillQuery({ ...line, sku: 'ZZ-901' }, 'sku', true)).toBe('ZZ-901')
    expect(refillQuery({ name: 'ZZ-900', sku: '' }, 'name', true)).toBe('ZZ-900')
    expect(refillQuery({ ...line, sku: '0 250 212 009', name: 'BOSCH 0250212009' }, 'name', true)).toBeNull()
  })
  it('keeps typed prices and name when switching source, even if the price list is higher', () => {
    const fromAnother = { ...line, supplier_id: 'other' }
    expect({ ...fromAnother, ...sourcePatch(fromAnother, offer, [offer]) }).toMatchObject(line)
    expect({ ...line, ...warehouseCardPatch(line, card) }).toMatchObject({
      name: line.name, buy_price: line.buy_price, sell_price: line.sell_price, source_type: 'warehouse', supplier_id: '',
    })
    expect(currentSourceKey({ ...line, supplier_id: '', source_manual: true }, [offer])).toBe('supplier')
    expect(sourcePatch({ ...line, buy_manual: false }, offer, [offer]).buy_price).toBe('335.00')
  })
  it('protects a saved nonzero cost and name but allows an empty cost to be filled', () => {
    const stored = { ...line, id: 'i', qty: 1, buy_price: 28115, sell_price: 39725, order_id: 'o', product_id: null,
      item_type: 'product', item_status: 'pending', expected_date: null } satisfies CustomerOrderItem
    const restored = savedOrderLine(stored)
    expect(restored).toMatchObject({ buy_price: '281.15', sell_price: '397.25', buy_manual: true, sell_manual: true })
    expect(sourcePatch(restored, offer, [offer])).not.toHaveProperty('buy_price')
    expect(warehouseCardPatch(restored, card)).not.toHaveProperty('name')
    expect(sourcePatch(savedOrderLine({ ...stored, buy_price: 0 }), offer, [offer]).buy_price).toBe('335.00')
  })
})
