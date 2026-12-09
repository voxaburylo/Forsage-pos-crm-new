import { describe, expect, it } from 'vitest'
import { manualOrderPrice, markedUpPrice } from './orderManualPrice'
import { autoPriceMode } from './orderLineAutoPrice'
import { sourcePatch, warehouseCardPatch } from './orderLineSources'
import { validateOrderRows } from './orderUx'
import type { Product } from '@/types/product'

const card = { name: 'Тестова деталь', sku: '317 428', product_id: 'p', qty: '1', sell_price: '1070', buy_price: '746.71', supplier_id: 'a' }
const elit = { key: 'e', supplier: 'Еліт', supplier_id: 'e', warehouse: 'Київ', qty: 2, days: 1, sell: 100000, buy: 76550, brand: 'TEST' }
describe('manual prices in orders', () => {
  it('keeps a negotiated price on a card and a free supplier line, with or without a saved id', () => {
    for (const product_id of [null, 'p']) {
      for (const id of [undefined, 'saved']) {
        const row = { ...card, id, product_id, ...manualOrderPrice('990,00') }
        const changed = { ...row, ...sourcePatch(row, elit, [elit]) }
        expect(changed).toMatchObject({ sell_price: '990,00', buy_price: '765.50', supplier_id: 'e' })
        expect(autoPriceMode(changed, true)).toBeNull()
        expect(validateOrderRows([changed])).toBeNull()
        expect(warehouseCardPatch(row, { id: 'p', retail_price: 107000 } as Product)).not.toHaveProperty('sell_price')
      }
    }
  })
  it('warns about an increased cost instead of rewriting the negotiated price', () => {
    const row = { ...card, ...manualOrderPrice('760') }
    const result = { ...row, ...sourcePatch(row, elit, [elit]) }
    expect(result.sell_price).toBe('760')
    expect(autoPriceMode(result, true)).toBeNull()
    expect(validateOrderRows([result])).toContain('нижча за закупку')
    expect(validateOrderRows([{ ...result, sell_price: '765.50' }])).toBeNull()
    expect(validateOrderRows([{ ...result, item_status: 'returned' }])).toBeNull()
  })
  it('lets an explicit markup lower the price without rounding below cost', () => {
    expect(markedUpPrice(746.71, 30, { enabled: true, step: 500, dir: 'up' })).toEqual(manualOrderPrice('975'))
    expect(markedUpPrice(746.71, 0, { enabled: true, step: 500, dir: 'down' })).toEqual(manualOrderPrice('746.71'))
    expect(sourcePatch(card, elit, [elit])).not.toHaveProperty('sell_price')
  })
})
