import { expect, it } from 'vitest'
import { conflictingProducts, isProductCodeConflict, uniqueScannedProduct } from './productCodeConflict'

const first = { id: 'first', sku: 's-100', barcode: '123', additional_barcodes: ['321'] }
const other = { id: 'second', sku: '321', barcode: '999' }

it('requires an explicit choice for a barcode shared with an article', () => {
  expect(conflictingProducts('321', [first, other])).toBe(true)
  expect(conflictingProducts('123', [first, { ...other, sku: '123' }])).toBe(true)
  expect(conflictingProducts('321', [first, first])).toBe(false)
  expect(conflictingProducts('s-100', [first, other])).toBe(false)
  expect(isProductCodeConflict(new Error('IPC error: Код відповідає кільком товарам. Скан не додано.'))).toBe(true)
  expect(isProductCodeConflict(Object.assign(Error(), { code: 'AMBIGUOUS_PRODUCT_CODE' }))).toBe(true)
  expect(isProductCodeConflict(new Error('HTTP 500'))).toBe(false)
})

it('deduplicates IndexedDB indexes without silently choosing among live cards', () => {
  expect(uniqueScannedProduct([first, first, { ...other, is_active: 0 }])).toBe(first)
  expect(uniqueScannedProduct([{ ...first, deleted_at: '2026-01-01' }])).toBeNull()
  expect(() => uniqueScannedProduct([first, other])).toThrow('Код відповідає кільком товарам')
})
