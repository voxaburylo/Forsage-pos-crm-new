import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { invoiceNumberDigits, mergeInvoiceIdentity, sameInvoiceNumber, sameSupplier, supplierWords } from './aiInvoiceIdentity.js'
import { mergeAiInvoicePages } from './aiInvoiceResponse.js'

// 30.11.2026, власник: три фото однієї накладної — «На фото різні постачальники або номери накладної. Неповну накладну
// не створено». Реквізити порівнювались буква в букву, а ШІ читає кожне фото окремо.
describe('the same supplier read differently on different photos', () => {
  it('legal form, quotes, case and punctuation do not make a different supplier', () => {
    expect(sameSupplier('ТОВ «Автокомфорт»', 'Автокомфорт')).toBe(true)
    expect(sameSupplier('ТОВ "АВТОКОМФОРТ"', 'автокомфорт тов')).toBe(true)
    expect(sameSupplier('ФОП Іваненко І.І.', 'Іваненко Іван Іванович')).toBe(true)
    expect(sameSupplier('Автокомфорт', 'Автокомфорт Плюс')).toBe(true)
    expect(supplierWords('ТОВ «Сервіс-Авто s»')).toEqual(['сервіс', 'авто', 's'])
    // Назва лише з форми власності не стає порожньою.
    expect(supplierWords('ТОВ')).toEqual(['тов'])
  })
  it('Latin letters that look like Cyrillic and one wrong letter of recognition are the same word', () => {
    // «Автокомфорт» з латинськими «o», «p», «a».
    expect(sameSupplier('Автокомфорт', 'Aвтoкoмфopт')).toBe(true)
    expect(sameSupplier('Автокомфорт', 'Автокомфорг')).toBe(true)
    expect(sameSupplier('Vitol', 'VITOL LLC')).toBe(true)
    expect(sameSupplier('HOCO Ukraine s', 'Hoco')).toBe(true)
  })
  it('different suppliers stay different', () => {
    expect(sameSupplier('Автокомфорт', 'Технікс')).toBe(false)
    expect(sameSupplier('Омега', 'Омела')).toBe(false)
    expect(sameSupplier('ФОП Іваненко', 'ФОП Петренко')).toBe(false)
    expect(sameSupplier('Vitol', 'GPL')).toBe(false)
  })
})

describe('the same invoice number read differently', () => {
  it('«№», a date after «від», leading zeros and a prefix are not part of the number', () => {
    expect(invoiceNumberDigits('№ 000123 від 30.11.2026')).toBe('123')
    expect(invoiceNumberDigits('РН-000123')).toBe('123')
    expect(invoiceNumberDigits('123 від 30 листопада 2026 р.')).toBe('123')
    expect(invoiceNumberDigits('Накладна 36214 30.11.2026')).toBe('36214')
    expect(sameInvoiceNumber('№ 000123 від 30.11.2026', '123')).toBe(true)
    expect(sameInvoiceNumber('РН-0000123', 'PH-123')).toBe(true)
    expect(sameInvoiceNumber('123/45', '0123/45')).toBe(true)
    expect(sameInvoiceNumber('А-s', 'A s')).toBe(true)
  })
  it('different numbers stay different', () => {
    expect(sameInvoiceNumber('123', '124')).toBe(false)
    expect(sameInvoiceNumber('123', '1234')).toBe(false)
    expect(sameInvoiceNumber('123/45', '12345')).toBe(false)
    expect(sameInvoiceNumber('36214', 'б/н')).toBe(false)
  })
})

describe('merging the requisites of several photos', () => {
  it('keeps the first value; the same by meaning gives no note, a really different one gives a note', () => {
    const merged: { supplier_name?: string; invoice_number?: string } = {}
    expect(mergeInvoiceIdentity(merged, 'supplier_name', ' ТОВ «Автокомфорт» ', 'Фото 1')).toBeNull()
    expect(mergeInvoiceIdentity(merged, 'supplier_name', 'Автокомфорт', 'Фото 2')).toBeNull()
    expect(mergeInvoiceIdentity(merged, 'invoice_number', '№ 123 від 30.11.2026', 'Фото 1')).toBeNull()
    expect(mergeInvoiceIdentity(merged, 'invoice_number', '0123', 'Фото 3')).toBeNull()
    expect(merged).toEqual({ supplier_name: 'ТОВ «Автокомфорт»', invoice_number: '№ 123 від 30.11.2026' })
    expect(mergeInvoiceIdentity(merged, 'supplier_name', 'Технікс', 'Фото 3')).toBe('Фото 3: постачальника прочитано як «Технікс», а раніше — «ТОВ «Автокомфорт»». Узято «ТОВ «Автокомфорт»» — перевірте, що це одна накладна.')
    expect(mergeInvoiceIdentity(merged, 'invoice_number', '999', 'Фото 3')).toContain('номер накладної прочитано як «999»')
    expect(merged.supplier_name).toBe('ТОВ «Автокомфорт»')
    expect(mergeInvoiceIdentity(merged, 'supplier_name', '   ', 'Фото 4')).toBeNull()
  })

  it('the owner case: three photos of one invoice are one draft, not a refusal', () => {
    const product = { name: 'Фільтр масляний s', qty: 2, purchase_price_uah: 150 }
    const invoice = mergeAiInvoicePages([
      { products: [product], supplier_name: 'ТОВ "Автокомфорт"', invoice_number: '№ 000457 від 28.11.2026' },
      { products: [product, product], supplier_name: 'Автокомфорт', invoice_number: '457' },
      { products: [product], supplier_name: 'АВТОКОМФОРТ ТОВ', invoice_total: 1200 },
    ])
    expect(invoice.products).toHaveLength(4)
    expect(invoice.supplier_name).toBe('ТОВ "Автокомфорт"')
    expect(invoice.invoice_number).toBe('№ 000457 від 28.11.2026')
    expect(invoice.invoice_total).toBe(1200)
    expect(invoice.total_note).toBeUndefined()
  })

  it('two really different documents in one send: a draft with a clear note for the person, before the totals note', () => {
    const product = { name: 'Колодки s', qty: 1, purchase_price_uah: 100 }
    const invoice = mergeAiInvoicePages([
      { products: [product], supplier_name: 'Автокомфорт', invoice_number: '457' },
      { products: [product], supplier_name: 'Технікс', invoice_number: '9001', invoice_total: 500 },
    ])
    expect(invoice.supplier_name).toBe('Автокомфорт')
    expect(invoice.total_note).toMatch(/^Фото 2: постачальника прочитано як «Технікс»[\s\S]*Фото 2: номер накладної прочитано як «9001»[\s\S]*Підсумок накладної 500,00 грн/)
  })
})

describe('one rule on the server and in the web', () => {
  it('the web copy carries the same code', () => {
    const body = (relative: string) => {
      const text = readFileSync(new URL(relative, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
      return text.slice(text.indexOf('const LOOKALIKE'))
    }
    const server = body('./aiInvoiceIdentity.ts')
    expect(server.length).toBeGreaterThan(2000)
    expect(body('../../../apps/web/src/features/ai/aiInvoiceIdentity.ts')).toBe(server)
  })
  it('neither side refuses an invoice for differently read requisites any more', () => {
    const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8')
    expect(read('./aiInvoiceResponse.ts')).not.toContain("invalidInvoice('На фото різні постачальники")
    expect(read('../../../apps/web/src/features/ai/aiSupplyResponse.ts')).not.toContain("'conflict')")
  })
})
