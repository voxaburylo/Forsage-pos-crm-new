import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Product } from '@/types/product'
import type { LineItem } from './invoiceFormModel'
import { cardInitialFromRow, rowAfterCardSaved, rowHasCard } from './invoiceRowCardModel'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

// 03.12.2026, власник: «картка товару має бути не тільки в інвентаризації, а й у поступленні товарів — там, де я вписую
// крос-номери, характеристики, типи, колір, акумулятори, лампочки».
describe('the full product card in a receiving row', () => {
  const row: LineItem = { client_key: 'r1', product_name: ' Акумулятор Varta 60Ah ', sku: ' D59 ', barcode: '4016987119495', unit: 'шт',
    qty: 2, purchase_price: 250000, retail_price: 315000, category_id: 'cat-akb', total: 500000, storage_bin: 'A-1', is_new: true }

  it('a new row prefills the card with what is already typed; stock stays 0 — the invoice adds it when posted', () => {
    expect(rowHasCard(row)).toBe(false)
    expect(cardInitialFromRow(row)).toEqual({ name: 'Акумулятор Varta 60Ah', sku: 'D59', barcode: '4016987119495', category_id: 'cat-akb', unit: 'шт',
      purchase_price: '2500.00', retail_price: '3150.00', storage_bin: 'A-1', qty_on_hand: '0' })
    expect(cardInitialFromRow({ ...row, unit: 'пар', purchase_price: 0, retail_price: 0, photo_url: 'blob:x' })).toMatchObject({ unit: 'шт', purchase_price: '', retail_price: '' })
    expect(cardInitialFromRow({ ...row, photo_url: 'https://x/p.jpg' }).photo_url).toBe('https://x/p.jpg')
  })

  it('after saving, the row takes the card’s name, article, barcode, folder and photo; invoice quantity and purchase stay', () => {
    const product = { id: 'p1', name: 'Акумулятор VARTA Blue Dynamic 60Ah D59', sku: 'D59', barcode: '4016987119495', category_id: 'cat-akb2',
      storage_bin: 'A-2', photo_url: 'https://x/varta.jpg', unit: 'шт', purchase_price: 240000, retail_price: 320000 } as unknown as Product
    const bind = (item: LineItem, card: Product): LineItem => ({ ...item, product_id: card.id, is_new: false, product_name: card.name, category_id: item.category_id,
      purchase_price: item.purchase_price, retail_price: Math.max(item.retail_price, card.retail_price), photo_url: card.photo_url ?? null, total: 0 })
    const next = rowAfterCardSaved(row, product, bind)
    expect(next).toMatchObject({ product_id: 'p1', is_new: false, product_name: 'Акумулятор VARTA Blue Dynamic 60Ah D59', category_id: 'cat-akb2',
      qty: 2, purchase_price: 250000, retail_price: 320000, total: 500000, photo_url: 'https://x/varta.jpg' })
    expect(rowHasCard(next)).toBe(true)
  })

  it('both row layouts (PC table and phone cards) have the card button; saving it updates the row through the same binding', () => {
    const form = read('./InvoiceFormPage.tsx')
    for (const row of ['./InvoiceTableRow.tsx', './InvoicePhoneRow.tsx'])
      expect(read(row)).toMatch(/<InvoiceRowCard (compact )?item=\{item\} disabled=\{api\.saving \|\| !api\.canEdit\} onSaved=\{product => api\.cardSaved\(item\.client_key, product\)\} \/>/)
    expect(form).toContain('cardSaved: applyCardSaved')
    expect(form).toContain('rowAfterCardSaved(row, product, bindProductToRow)')
  })

  it('the dialog is the same full card as in «Товари» and the revision, and its «Save» never submits the invoice form', () => {
    const card = read('./InvoiceRowCard.tsx')
    expect(card).toContain("import('@/features/products/ProductFormPage')")
    expect(card).toContain('<ProductEditor embedded wide')
    expect(card).toContain('onSubmit={event => event.stopPropagation()}')
    expect(card).toContain("productId={existing ? item.product_id : 'new'} initial={existing ? undefined : cardInitialFromRow(item)}")
    // «Скасувати» в картці закриває вікно (перевірено на копії каси 03.12: без цього вікно лишалось відкритим).
    expect(card).toContain('onCancel={() => { busy.current = false; setOpen(false) }}')
    const editor = read('../products/ProductFormPage.tsx')
    expect(editor).toMatch(/setForm\(JSON\.parse\(baseline\)\); setCatSearch\(null\); setBrandSearch\(null\)\s+onCancel\?\.\(\)/)
    // Нова картка з накладної: створення повідомляє рядок (раніше onSaved був лише для наявної картки).
    expect(editor).toContain("if (embedded) { setBaseline(JSON.stringify(form)); onSaved?.(data) }")
    expect(editor).toContain("!isEdit && initial ? { ...EMPTY, ...initial, qty_on_hand: '0' } : EMPTY")
  })
})
