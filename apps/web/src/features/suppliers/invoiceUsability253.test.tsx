import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { invoiceActions, invoiceActionError } from './invoiceActions'
import { makeDraftItem } from './invoiceFormModel'
import { receivingErrorText } from './invoiceIdentifierConflicts'
import { bulkInvoicePrice, manualInvoicePrice } from './invoiceManualPrice'
import { captureInvoiceQuantities } from './invoiceQuantityGuard'
import { InvoiceMarkupInput, InvoiceQuantityInput, markupPercent } from './InvoiceRowFields'
import { appendInvoiceRows, draftFromSearch, looksLikeBarcode } from './invoiceRowsAppend'
import { supplierKeyboardChoice } from './supplierKeyboardChoice'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

// Огляд приходу 24.12.2026 (docs/UX_GOODS_AGENTS_2026-12-24.md), пакет 253.
describe('receiving usability, package 253', () => {
  it('a barcode never becomes a quantity', () => {
    const row = { client_key: 'a', qty: 1, purchase_price: 100, total: 100 }
    expect(() => captureInvoiceQuantities([row], [{ client_key: 'a', value: '4820147864190' }])).toThrow('схожа на штрихкод')
    expect(captureInvoiceQuantities([row], [{ client_key: 'a', value: '1500' }])[0].qty).toBe(1500)
    expect(looksLikeBarcode('4820147864190')).toBe(true)
    expect(looksLikeBarcode('1500')).toBe(false)
  })
  it('the markup is empty until there is a sale price, not −100', () => {
    expect(markupPercent({ purchase_price: 20000, retail_price: 0 })).toBeNull()
    expect(markupPercent({ purchase_price: 20000, retail_price: 32000 })).toBe(60)
    expect(renderToStaticMarkup(<InvoiceMarkupInput className="" onPrice={() => {}} item={makeDraftItem({ purchase_price: 20000 })} />)).toContain('value=""')
    expect(renderToStaticMarkup(<InvoiceQuantityInput rowKey="a" value={3} className="" onChange={() => {}} onScan={() => {}} />)).toContain('value="3"')
  })
  it('a wrong group markup can be corrected down, but never below the card or a manual price', () => {
    expect(bulkInvoicePrice(makeDraftItem({ purchase_price: 10000, retail_price: 20000 }), 13000)).toBe(13000)
    expect(bulkInvoicePrice(makeDraftItem({ retail_price: 20000, product_base: { purchase_price: 9000, retail_price: 15000 } as never }), 13000)).toBe(15000)
    const manual = makeDraftItem({ purchase_price: 10000 })
    expect(bulkInvoicePrice({ ...manual, ...manualInvoicePrice(manual, 17500) }, 13000)).toBe(17500)
  })
  it('an imported row joins an existing one only at the same purchase price', () => {
    const current = [makeDraftItem({ product_id: 'p', qty: 2, purchase_price: 5000, total: 10000 })]
    const same = appendInvoiceRows(current, [makeDraftItem({ product_id: 'p', qty: 3, purchase_price: 5000 })])
    expect(same.merged).toBe(1)
    expect(same.items).toHaveLength(1)
    expect(same.items[0]).toMatchObject({ qty: 5, total: 25000, client_key: current[0].client_key })
    const other = appendInvoiceRows(current, [makeDraftItem({ product_id: 'p', qty: 3, purchase_price: 6000, total: 18000 })])
    expect(other.merged).toBe(0)
    expect(other.items.map(item => item.purchase_price)).toEqual([5000, 6000])
  })
  it('text that was not found moves to the new row', () => {
    expect(draftFromSearch('4820147864190')).toEqual({ barcode: '4820147864190' })
    expect(draftFromSearch(' WS-9428s ')).toEqual({ sku: 'WS-9428s' })
    expect(draftFromSearch('Фільтр масла Bosch s4')).toEqual({ product_name: 'Фільтр масла Bosch s4' })
    expect(draftFromSearch('  ')).toEqual({})
  })
  it('Enter and Tab accept the only supplier found', () => {
    expect(supplierKeyboardChoice([{ id: 'a', name: 'Технікс' }], 'техн', -1, true)?.id).toBe('a')
    expect(supplierKeyboardChoice([{ id: 'a', name: 'Технікс' }], 'техн', -1, false)).toBeUndefined()
    expect(supplierKeyboardChoice([{ id: 'a', name: 'Технікс' }], '', -1, true)).toBeUndefined()
  })
  it('a paid posted invoice explains why it cannot be cancelled; service marks are not shown', () => {
    const posted = { status: 'posted', total: 1000, paid_amount: 1000, supplier_id: 's' } as never
    expect(invoiceActions(posted, 'manager')).toMatchObject({ canCancel: false, paidLocked: true })
    expect(invoiceActions(posted, 'owner')).toMatchObject({ canCancel: true, paidLocked: false })
    expect(invoiceActions(posted, 'admin')).toMatchObject({ canCancel: false, paidLocked: true })
    expect(invoiceActions({ status: 'posted', total: 1000, paid_amount: 0, supplier_id: 's' } as never, 'manager')).toMatchObject({ canCancel: true, paidLocked: false })
    expect(invoiceActionError(new Error('DOCUMENT_CONFLICT: Стан змінився'), 'x')).toBe('Стан змінився')
    expect(receivingErrorText('DOCUMENT_CONFLICT: Стан змінився').text).toBe('Стан змінився')
  })
  it('the form keeps the calculation when the cursor enters the sale price, and opens the posted invoice', () => {
    const form = read('./InvoiceFormPage.tsx')
    const begin = form.slice(form.indexOf('function beginMoneyEdit('), form.indexOf('function changeMoney('))
    expect(begin).not.toContain('invalidate')
    expect(form.slice(form.indexOf('function changeMoney('), form.indexOf('function pasteMoney('))).toContain('invalidate')
    expect(form).toContain('navigate(posted, { replace: true, state: location.state })')
    expect(read('./InvoiceDetailPage.tsx')).toContain('new?clone=${id}&edit=1')
  })
  it('an ambiguous row does not cancel the matching of the others; a cleared rate stays cleared', () => {
    expect(read('./InvoiceFormPage.tsx')).toContain('problems.push(new InvoiceImportMatchError(item, error))')
    const modal = read('./InvoiceImportModal.tsx')
    expect(modal).toContain('rateFilled.current === currency')
    expect(modal).toContain('explicitClose')
  })
})
