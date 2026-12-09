import { describe, expect, it } from 'vitest'
import type { Product } from '@/types/product'
import { automaticInvoicePrice, hasManualPrice, manualInvoicePrice, manualPriceProblem } from './invoiceManualPrice'
import { bindProductToRow } from './invoiceRowBinding'
import { invoiceProductBase, type LineItem } from './invoiceFormModel'

const product = { id: 'p', name: 'Тест', sku: '317428', purchase_price: 81000, retail_price: 107000 } as Product
const line: LineItem = { client_key: 'q', product_id: 'p', product_base: invoiceProductBase(product), product_name: 'Тест',
  sku: product.sku, purchase_price: 74671, retail_price: 107000, category_id: null, total: 74671, qty: 1 }
describe('lower a sale price explicitly in a receiving line', () => {
  it('retains the manual price across calculations, draft reload and matching the same card', () => {
    const item = JSON.parse(JSON.stringify({ ...line, ...manualInvoicePrice(line, 99000) }))
    expect(manualPriceProblem(item)).toBeNull()
    expect(automaticInvoicePrice(item, 110000)).toBe(99000)
    expect(automaticInvoicePrice(item, 97500)).toBe(99000)
    expect(bindProductToRow(item, product).retail_price).toBe(99000)
    expect(hasManualPrice(bindProductToRow(item, { ...product, id: 'other' }))).toBe(false)
    expect(automaticInvoicePrice(line, 97500)).toBe(107000)
    expect(automaticInvoicePrice(line, 115000)).toBe(115000)
  })
  it('rejects a manual price below the new cost, permits equal prices and does not infer manual consent from a grid price', () => {
    const typed = { ...line, ...manualInvoicePrice(line, 74671) }
    expect(manualPriceProblem(typed)).toBeNull()
    expect(manualPriceProblem({ ...typed, purchase_price: 74672 })).toContain('закупку')
    expect(hasManualPrice({ ...typed, retail_price: 99000 })).toBe(false)
    expect(hasManualPrice(line)).toBe(false)
  })
})
