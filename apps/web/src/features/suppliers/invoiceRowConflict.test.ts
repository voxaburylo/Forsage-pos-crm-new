import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Product } from '@/types/product'
import type { LineItem } from './invoiceFormModel'
import { bindProductToRow } from './invoiceRowBinding'
import { conflictCardLabel, conflictReason, isOtherCardProblem, rowConflictCards, rowSkuForLookup } from './invoiceRowConflictModel'

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const card = (id: string, name: string, sku: string, extra: Partial<Product> = {}) => ({ id, name, sku, qty_on_hand: 2, retail_price: 26000, purchase_price: 15000, ...extra }) as unknown as Product
const row = (extra: Partial<LineItem> = {}) => ({
  client_key: 'r1', product_id: '', product_name: 'Сайлентблок рулевых тяг ВАЗ 2108', sku: 'SB-2108s', barcode: '2005018495198',
  qty: 2, purchase_price: 18000, retail_price: 0, total: 36000, unit: 'шт', category_id: null, storage_bin: null, photo_url: null, ...extra,
}) as unknown as LineItem

// 03.12.2026 (власник): «то товар є в базі під іншим артикулом, то по цьому штрихкоду інший товар — хотілося б вводити
// ці зміни в приходній накладній і зберігати відредаговану картку, а не ловити постійно червоні попередження».
describe('invoice red row: the article or barcode belongs to another card', () => {
  it('recognises exactly the two refusals of the till about another card', () => {
    const till = read('../../../../desktop/src/repositories/receivingCommit.ts')
    for (const text of ['Введений артикул/штрихкод належить іншому товару. Виберіть його явно.', 'Артикул або штрихкод належать різним карткам. Виберіть правильний товар.']) {
      expect(till).toContain(text)
      expect(isOtherCardProblem(text)).toBe(true)
    }
    expect(isOtherCardProblem('Є кілька товарів із точною назвою: арт. 1')).toBe(false)
    expect(isOtherCardProblem('Вкажіть назву товару')).toBe(false)
  })

  it('lists other cards only, one entry per card, saying what each one holds', () => {
    const x = card('x', 'Старий сайлентблок', 'SB-2108s')
    expect(rowConflictCards(row(), x, x)).toEqual([{ product: x, bySku: true, byBarcode: true }])
    const y = card('y', 'Інший товар', 'Y-1')
    expect(rowConflictCards(row(), x, y).map(item => [item.product.id, item.bySku, item.byBarcode])).toEqual([['x', true, false], ['y', false, true]])
    // Картка, до якої рядок уже привʼязано, — не конфлікт.
    expect(rowConflictCards(row({ product_id: 'x' }), x, y).map(item => item.product.id)).toEqual(['y'])
    expect(rowConflictCards(row(), null, undefined)).toEqual([])
    expect(conflictReason({ product: x, bySku: true, byBarcode: true }, row())).toBe('артикул «SB-2108s» і штрихкод «2005018495198» належать картці «Старий сайлентблок»')
    expect(conflictReason({ product: y, bySku: false, byBarcode: true }, row())).toBe('Є ще такий товар з таким штрихкодом «2005018495198»: «Інший товар»')
    expect(conflictCardLabel(x)).toBe('арт. SB-2108s · залишок 2 · 260.00 грн')
  })

  it('does not look up the service AUTO- articles the till makes itself', () => {
    expect(rowSkuForLookup(row({ sku: 'AUTO-1F2E' }))).toBe('')
    expect(rowSkuForLookup(row({ sku: '  SB-2108s ' }))).toBe('SB-2108s')
  })

  it('«it is the same goods» binds the row to that card and never lowers its selling price', () => {
    const bound = bindProductToRow(row({ retail_price: 20000 }), card('x', 'Старий сайлентблок', 'SB-2108s'))
    expect(bound).toMatchObject({ product_id: 'x', sku: 'SB-2108s', product_name: 'Старий сайлентблок', purchase_price: 18000, retail_price: 26000, total: 36000, is_new: false })
    expect(bindProductToRow(row({ retail_price: 30000 }), card('x', 'Старий сайлентблок', 'SB-2108s')).retail_price).toBe(30000)
  })

  it('the red plate offers «open the card» and «the same goods» (no taking barcodes: one barcode per card, 03.12), and both rows of the form pass the row in', () => {
    const plate = read('./InvoiceRowConflict.tsx')
    for (const label of ['Відкрити картку', 'Це той самий товар']) expect(plate).toContain(label)
    expect(plate).not.toContain('releaseBarcode')
    expect(plate).not.toContain('>Забрати штрихкод')
    expect(read('./InvoiceLineProblem.tsx')).toContain('<InvoiceRowConflict item={item} onChoose={onChoose} onResolved={onResolved} />')
    const form = read('./InvoiceFormPage.tsx')
    expect(form).toContain('clearProblem: () => setProblemLineKey(null)')
    for (const row of ['./InvoiceTableRow.tsx', './InvoicePhoneRow.tsx']) expect(read(row)).toContain('<InvoiceRowProblem item={item} api={api} />')
    expect(read('./InvoiceRowFields.tsx')).toContain('onResolved={api.clearProblem}')
    expect(form).not.toContain('function bindExistingProductToItem')
  })
})
