import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, afterEach, describe, it, expect } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalSupplyRepository } from '../src/repositories/supplyRepository'
import { LocalPosRepository } from '../src/repositories/posRepository'
import { commitReceiving, type ReceivingCommitInput, type ReceivingLine } from '../src/repositories/receivingCommit'
import { AiInvoiceMatcher } from '../src/repositories/aiInvoiceIdentity'
import { isDesktopChannelAllowed } from '../src/security/desktopAuthorization'

describe('atomic receiving on isolated SQLite', () => {
  let root: string, db: LocalDatabase, catalog: LocalCatalogRepository, supply: LocalSupplyRepository, supplier: string
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-receiving-atomic-'))
    db = new LocalDatabase(root); catalog = new LocalCatalogRepository(db); supply = new LocalSupplyRepository(db)
    supplier = supply.saveSupplier({ name: 'Тестовий постачальник' }).id
  })
  afterEach(() => { db.close(); if (path.dirname(root) === tmpdir() && path.basename(root).startsWith('forsage-receiving-atomic-')) rmSync(root, { recursive: true, force: true }) })
  const line = (overrides: Partial<ReceivingLine> = {}): ReceivingLine => ({ client_key: randomUUID(), product_name: 'Круг тестовий', sku: 'CIRCLE', qty: 98, purchase_price: 1000, retail_price: 1500, category_id: null, ...overrides })
  function body(items = [line()]): ReceivingCommitInput { return { invoice_id: randomUUID(), operation_id: randomUUID(), supplier_id: supplier, items, payments: [] } }
  function snapshot() {
    return Object.fromEntries(['products', 'product_barcodes', 'supply_invoices', 'supply_invoice_items', 'supplier_payments', 'cash_operations', 'inventory_movements', 'sync_outbox', 'app_meta']
      .map(table => [table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]))
  }
  function linked() {
    const product = catalog.saveProduct({ id: randomUUID(), sku: 'CIRCLE', name: 'Круг тестовий', purchase_price: 900, retail_price: 1500, qty_on_hand: 3,
      notes: 'Не стерти', specs: { size: '100мм' }, is_favorite: true })
    return line({ product_id: product.id, product_base: { name: product.name, sku: product.sku, barcode: null, retail_price: 1500, storage_bin: null, category_id: null, photo_url: null } })
  }
  it('blocks disputed AI rows even if the renderer omits the warning snapshot', () => {
    catalog.saveProduct({ id: randomUUID(), sku: 'ONE', name: 'Підшипник передній 2108 SSD', qty_on_hand: 0 })
    catalog.saveProduct({ id: randomUUID(), sku: 'TWO', name: 'Підшипник передній 2108 SSD', qty_on_hand: 0 })
    const item = line({ product_name: 'Підшипник передній 2108 SSD', sku: '', ai_review: { source: { name: 'Підшипник передній 2108 SSD' } } })
    const before = snapshot()
    expect(() => commitReceiving(db, body([item]))).toThrow('RECEIVING_LINE:0:')
    expect(snapshot()).toEqual(before)
  })
  it('checks AI units again before stock writes and preserves the current edited quantity', () => {
    const item = linked()
    item.ai_review = { source: { name: item.product_name, qty: 46, purchase_price_uah: 10 } }
    const before = snapshot()
    expect(() => commitReceiving(db, body([{ ...item, unit: 'компл' }]))).toThrow('одиниця')
    expect(snapshot()).toEqual(before)
    const saved = commitReceiving(db, body([{ ...item, qty: 98, unit: 'шт' }]))
    expect(saved.items[0].qty).toBe(98)
    expect(catalog.findById(item.product_id!)?.qty_on_hand).toBe(101)
  })
  it('remembers a confirmed 1:1 unit per card: «пар» once confirmed as «шт» is not asked again (20.11.2026)', () => {
    const item = linked(), id = item.product_id!
    const tenant = (db.prepare('SELECT tenant_id FROM products WHERE id=?').get(id) as { tenant_id: string }).tenant_id
    const row = (unit: string) => ({ name: item.product_name, unit, qty: 5, purchase_price_uah: 21.06, match_choice: id })
    expect(new AiInvoiceMatcher(db, tenant).previewRows([row('пар')])[0].validation_errors?.join(' ')).toContain('одиниця')
    // Упаковку не запам'ятовуємо навіть після підтвердження — там кількість може відрізнятися.
    commitReceiving(db, body([{ ...item, unit: 'шт', ai_review: { source: { name: item.product_name, unit: 'упак' }, choice: id } }]))
    expect(new AiInvoiceMatcher(db, tenant).previewRows([row('упак')])[0].validation_errors?.join(' ')).toContain('одиниця')
    // Власник раз натиснув «Рахувати в одиницях картки»: рядок проведено в «шт».
    const nextDelivery = body([{ ...item, unit: 'шт', ai_review: { source: { name: item.product_name, unit: 'пар' }, choice: id } }])
    commitReceiving(db, { ...nextDelivery, repeat_confirmation: reviewToken(nextDelivery) })
    const next = new AiInvoiceMatcher(db, tenant).previewRows([row('пар'), row('пари')])
    expect(next.map(review => review.validation_errors)).toEqual([[], []])
    expect(next.map(review => review.unit_as_card)).toEqual(['шт', 'шт'])
    // Інша картка цього не успадковує.
    const other = catalog.saveProduct({ id: randomUUID(), sku: 'GLOVE-2', name: 'Рукавички інші', qty_on_hand: 0 })
    expect(new AiInvoiceMatcher(db, tenant).previewRows([{ ...row('пар'), name: other.name, match_choice: other.id }])[0].validation_errors?.join(' ')).toContain('одиниця')
    expect(catalog.findById(id)?.qty_on_hand).toBe(3 + 98 + 98)
  })
  it('counts invoice pairs as «компл»: a «компл» or old «Пара» card takes «пар» without asking (20.11.2026)', () => {
    const kit = catalog.saveProduct({ id: randomUUID(), sku: 'KIT-1', name: 'Рукавички комплект', unit: 'компл', qty_on_hand: 0 })
    const pair = catalog.saveProduct({ id: randomUUID(), sku: 'PAIR-1', name: 'Рукавички пара', unit: 'Пара', qty_on_hand: 0 })
    const tenant = (db.prepare('SELECT tenant_id FROM products WHERE id=?').get(kit.id) as { tenant_id: string }).tenant_id
    const reviews = new AiInvoiceMatcher(db, tenant).previewRows([
      { name: kit.name, unit: 'пар', qty: 5, purchase_price_uah: 20, match_choice: kit.id },
      { name: pair.name, unit: 'пари', qty: 5, purchase_price_uah: 20, match_choice: pair.id },
    ])
    expect(reviews.map(review => review.validation_errors)).toEqual([[], []])
    const saved = commitReceiving(db, body([line({ sku: 'NEW-GLOVE', product_name: 'Рукавички нові', qty: 5, unit: 'пар', ai_review: { source: { name: 'Рукавички нові' }, choice: 'new' } })]))
    expect(catalog.findById(saved.items[0].product_id)?.unit).toBe('компл')
  })
  it('creates an AI new card, brand and folder only with final posting; a replay is harmless', () => {
    const item = line({ sku: 'NEW-AI', product_name: 'Ключ NewBrand 20 дюймів', qty: 1, unit: 'pcs',
      ai_category_name: 'Ключі нові', ai_review: { source: { name: 'Ключ 20 дюймів', brand: 'NewBrand' }, choice: 'new' } })
    const input = body([item]), before = snapshot()
    expect(() => commitReceiving(db, { ...input, payments: [{ amount: 100, payment_method: 'cash', fund_source: 'cashbox' }] })).toThrow()
    expect(snapshot()).toEqual(before)
    expect(db.prepare("SELECT id FROM brands WHERE name='NewBrand'").get()).toBeUndefined()
    const saved = commitReceiving(db, input)
    const product = catalog.findById(saved.items[0].product_id)!
    expect(product).toMatchObject({ qty_on_hand: 1, unit: 'шт', barcode: null })
    expect(product.brand_id).toBeTruthy(); expect(product.category_id).toBeTruthy()
    const after = snapshot(); expect(commitReceiving(db, input).id).toBe(saved.id); expect(snapshot()).toEqual(after)
  })
  function reviewToken(input: ReceivingCommitInput) {
    const before = snapshot()
    let message = ''
    try { commitReceiving(db, input) } catch (error) { message = (error as Error).message }
    expect(snapshot()).toEqual(before)
    expect(message).toMatch(/RECEIVING_REPEAT:[a-f0-9]{64}:/)
    return message.split(':')[1]
  }
  it('rolls back a repeated delivery including its payment, binds review to contents and replays after confirmation', () => {
    const item = linked()
    const first = { ...body([item]), invoice_number: '№ 000800' }
    commitReceiving(db, first)
    const second = { ...body([item]), invoice_number: '0800' }
    second.payments.push({ amount: 10000, payment_method: 'cash', fund_source: 'owner_funds' })
    const token = reviewToken(second)
    const changed = { ...second, items: [{...item, qty: 90}], repeat_confirmation: token }
    expect(reviewToken(changed)).not.toBe(token)
    const accepted = commitReceiving(db, { ...second, repeat_confirmation: token })
    const after = snapshot()
    expect(commitReceiving(db, second).id).toBe(accepted.id)
    expect(snapshot()).toEqual(after)
    expect(catalog.findById(item.product_id!)?.qty_on_hand).toBe(199)
    expect(after.supplier_payments).toHaveLength(1)
  })
  it('checks repeated receipts even when one quantity is split over multiple lines', () => {
    const row = linked()
    commitReceiving(db, body([{ ...row, qty: 2 }]))
    reviewToken(body([{ ...row, qty: 1 }, { ...row, client_key: randomUUID(), qty: 1 }]))
  })
  it('checks old drafts against their original delivery period before posting', () => {
    const row = linked()
    const first = commitReceiving(db, body([row]))
    const draft = supply.createInvoice({ supplier_id: supplier, items: [{ product_id: row.product_id!, qty: 98, purchase_price: 1000 }] })
    db.prepare("UPDATE supply_invoices SET created_at=datetime('now','-121 days'), posted_at=datetime('now','-113 days') WHERE id=?").run(first.id)
    db.prepare("UPDATE supply_invoices SET created_at=datetime('now','-121 days') WHERE id=?").run(draft.id)
    const before = snapshot()
    expect(() => supply.postInvoice(draft.id)).toThrow('RECEIVING_REPEAT:')
    expect(snapshot()).toEqual(before)
  })
  it('compares unnumbered lines even after a price correction and permits other suppliers', () => {
    const item = linked()
    commitReceiving(db, body([item]))
    const changed = body([{ ...item, purchase_price: 970 }])
    reviewToken(changed)
    const other = supply.saveSupplier({ name: 'Інший постачальник' })
    expect(commitReceiving(db, { ...changed, supplier_id: other.id }).status).toBe('posted')
  })
  it('rejects eight-digit unit prices but allows a large multi-unit total', () => {
    for (const field of ['purchase_price','retail_price']) {
      const before = snapshot()
      expect(() => commitReceiving(db, body([line({ qty: 1, [field]: 1234567000 })]))).toThrow('штрихкод')
      expect(snapshot()).toEqual(before)
    }
    expect(commitReceiving(db, body([line({ qty: 100, purchase_price: 12000000, retail_price: 15000000 })])).total).toBe(1200000000)
  })
  it('computes debt per supplier independently of the first invoice', () => {
    const item = linked()
    for (const reversed of [false,true]) {
      const other = supply.saveSupplier({name:'Перевірка ' + reversed})
      const unpaid = { ...body([{...item, qty:2}]), supplier_id: other.id }
      const paid = { ...body([{...item, qty:1}]), supplier_id: other.id }
      paid.payments.push({amount:1000,payment_method:'cash',fund_source:'owner_funds'})
      for (const doc of reversed ? [unpaid, paid] : [paid, unpaid]) commitReceiving(db, doc)
    }
    const report = supply.getSupplierDebts()
    expect(report.total_debt).toBe(4000)
    expect(report.suppliers.map((r: {balance: number}) => r.balance)).toEqual([2000,2000])
  })
  it('creates products, posts 98 and split payments once, including after restart', () => {
    const pos = new LocalPosRepository(db), cashier = randomUUID()
    const shift = pos.openShift({ cashier_id: cashier, opening_cash: 60000 })
    const input = body(); input.payments = [
      { amount: 50000, payment_method: 'cash', fund_source: 'cashbox', shift_id: shift },
      { amount: 48000, payment_method: 'cash', fund_source: 'owner_funds' },
    ]
    const saved = commitReceiving(db, input)
    expect(saved.status).toBe('posted'); expect(saved.total).toBe(98000); expect(saved.paid_amount).toBe(98000)
    expect(catalog.findById(saved.items[0].product_id)?.qty_on_hand).toBe(98)
    expect(pos.getExpectedCash(cashier)?.expected_amount).toBe(10000)
    const before = snapshot(); db.close(); db = new LocalDatabase(root)
    expect(commitReceiving(db, input).id).toBe(saved.id); expect(snapshot()).toEqual(before)
  })
  it('changed retry after lost reply cannot create a second document or payment', () => {
    const input = body(); commitReceiving(db, input); const before = snapshot()
    expect(() => commitReceiving(db, { ...input, items: [line({ qty: 99 })] })).toThrow('Повтор операції')
    expect(() => commitReceiving(db, { ...input, operation_id: randomUUID(), items: [line({ qty: 99 })] })).toThrow('DOCUMENT_CONFLICT')
    expect(snapshot()).toEqual(before)
  })
  it('rolls back earlier product writes and first payment if the second payment fails', () => {
    const first = linked(); const input = body([{ ...first, retail_price: 2500 }, line({ sku: 'NEW', product_name: 'Новий товар' })])
    input.payments = [{ amount: 100, payment_method: 'cash', fund_source: 'owner_funds' }, { amount: 100, payment_method: 'cash', fund_source: 'cashbox' }]
    const before = snapshot(); expect(() => commitReceiving(db, input)).toThrow(/змін|кас/i); expect(snapshot()).toEqual(before)
  })
  it('rolls back every record when the final posted outbox fails', () => {
    const input = body([linked(), line({ sku: 'NEW', product_name: 'Новий товар' })])
    input.payments = [{ amount: 100, payment_method: 'cash', fund_source: 'owner_funds' }]
    db.exec("CREATE TRIGGER fail_final BEFORE INSERT ON sync_outbox WHEN NEW.operation_type = 'supplier_invoice.posted' BEGIN SELECT RAISE(ABORT, 'test final failure'); END")
    const before = snapshot(); expect(() => commitReceiving(db, input)).toThrow('test final failure'); expect(snapshot()).toEqual(before)
  })
  it('rolls back even after posting if the durable operation receipt cannot be stored', () => {
    const input = body(); input.payments = [{ amount: 100, payment_method: 'cash', fund_source: 'owner_funds' }]
    db.exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON app_meta WHEN NEW.key LIKE 'mutation:receiving:%' BEGIN SELECT RAISE(ABORT, 'receipt failure'); END")
    const before = snapshot(); expect(() => commitReceiving(db, input)).toThrow('receipt failure'); expect(snapshot()).toEqual(before)
  })
  it('rolls back an existing draft including card edits on failure; then saves last quantity', () => {
    const row = linked(); const draft = supply.createInvoice({ supplier_id: supplier, items: [{ product_id: row.product_id!, qty: 46, purchase_price: 1000 }] })
    const input = { ...body([{ ...row, retail_price: 2000 }]), invoice_id: draft.id, expected_revision: draft.edit_revision }
    input.payments = [{ amount: 999999, payment_method: 'cash', fund_source: 'owner_funds' }]
    const before = snapshot(); expect(() => commitReceiving(db, input)).toThrow(/борг/); expect(snapshot()).toEqual(before)
    input.payments = []; const saved = commitReceiving(db, input)
    expect(saved.items[0].qty).toBe(98); expect(catalog.findById(row.product_id!)?.qty_on_hand).toBe(101)
    const stored = db.prepare('SELECT notes, specs_json, is_favorite FROM products WHERE id = ?').get(row.product_id!)
    expect(stored).toEqual({ notes: 'Не стерти', specs_json: '{"size":"100мм"}', is_favorite: 1 })
  })
  it('stale invoice prevents any product writes', () => {
    const row = linked(); const draft = supply.createInvoice({ supplier_id: supplier, items: [{ product_id: row.product_id!, qty: 46, purchase_price: 1000 }] })
    supply.updateInvoice(draft.id, { notes: 'Нові умови' })
    const before = snapshot(); expect(() => commitReceiving(db, { ...body([row]), invoice_id: draft.id, expected_revision: draft.edit_revision })).toThrow('DOCUMENT_CONFLICT'); expect(snapshot()).toEqual(before)
  })
  it('preserves a concurrent sale and unrelated card change while applying only edited fields', () => {
    const row = linked(); db.prepare('UPDATE products SET qty_on_hand = 2, storage_bin = ? WHERE id = ?').run('А-1', row.product_id!)
    commitReceiving(db, body([{ ...row, retail_price: 2000 }]))
    const saved = catalog.findById(row.product_id!)!; expect(saved.qty_on_hand).toBe(100); expect(saved.storage_bin).toBe('А-1'); expect(saved.retail_price).toBe(2000)
  })
  // 21.11.2026: два редактори змінили ціну — лишається БІЛЬША (правило власника: ціни автоматично не знижуємо),
  // замість відмови всієї накладної (37 відмов «Картка товару змінилася» в журналі).
  it('keeps the higher price when two editors changed the same price', () => {
    const row = linked(); db.prepare('UPDATE products SET retail_price = 1800 WHERE id = ?').run(row.product_id!)
    commitReceiving(db, body([{ ...row, retail_price: 2000 }]))
    expect(catalog.findById(row.product_id!)?.retail_price).toBe(2000)
  })
  it('never lowers a price someone raised while the invoice was open', () => {
    const row = linked(); db.prepare('UPDATE products SET retail_price = 1800 WHERE id = ?').run(row.product_id!)
    commitReceiving(db, body([{ ...row, retail_price: 1500 }]))
    expect(catalog.findById(row.product_id!)?.retail_price).toBe(1800)
  })
  it('applies the price typed for the selected card on receiving, including a lower price after restart', () => {
    const row = linked()
    const data = body([{ ...row, purchase_price: 800, retail_price: 1200, manual_retail: { product_id: row.product_id!, price: 1200 } }])
    const receipt = commitReceiving(db, data)
    expect(commitReceiving(db, data).id).toBe(receipt.id)
    db.close()
    db = new LocalDatabase(root)
    const saved = new LocalCatalogRepository(db).findById(row.product_id!)
    expect(saved).toMatchObject({ retail_price: 1200, purchase_price: 800, qty_on_hand: 101 })
  })
  it('does not allow a stale invoice to override a newer price from another manager', () => {
    const row = linked()
    db.prepare('UPDATE products SET retail_price = 1600 WHERE id = ?').run(row.product_id!)
    const before = snapshot()
    expect(() => commitReceiving(db, body([{ ...row, retail_price: 1200, manual_retail: { product_id: row.product_id!, price: 1200 } }]))).toThrow(/Ціну картки вже змінили/)
    expect(snapshot()).toEqual(before)
  })
  it('rejects manual retail below cost, mismatched price or card and unmatched SKU discounts atomically', () => {
    const row = linked()
    const before = snapshot()
    for (const entry of [
      { ...row, retail_price: 999, manual_retail: { product_id: row.product_id!, price: 999 } },
      { ...row, retail_price: 1200, manual_retail: { product_id: row.product_id!, price: 1299 } },
      { ...row, retail_price: 1200, manual_retail: { product_id: 'another', price: 1200 } },
      { ...row, product_id: undefined, retail_price: 1200, manual_retail: { product_id: null, price: 1200 } },
    ]) {
      expect(() => commitReceiving(db, body([entry]))).toThrow(/RECEIVING_LINE/)
      expect(snapshot()).toEqual(before)
    }
  })
  // 08.12.2026, слово власника «Так, заборонити»: накладна не знижує ціну наявної картки (з 01.11 знизились 23 картки —
  // зміна закупки в рядку сама ставила нижчу ціну за сіткою). Знизити — у картці або явною правкою ціни рядка (PR №175).
  it('a linked invoice line with a lower sale price does not lower the card price', () => {
    const row = linked()
    commitReceiving(db, body([{ ...row, purchase_price: 800, retail_price: 1200 }]))
    expect(catalog.findById(row.product_id!)?.retail_price).toBe(1500)
  })
  it('a line matched by article with a lower sale price does not lower the card price either', () => {
    const product = catalog.saveProduct({ id: randomUUID(), sku: 'SAME-ART', name: 'Товар за артикулом', purchase_price: 900, retail_price: 1500, qty_on_hand: 3 })
    commitReceiving(db, body([line({ sku: 'SAME-ART', product_name: 'Товар за артикулом', qty: 2, purchase_price: 700, retail_price: 1100 })]))
    const saved = catalog.findById(product.id)!
    expect(saved.retail_price).toBe(1500); expect(saved.qty_on_hand).toBe(5)
  })
  it('names the field and both values when two editors changed the same name', () => {
    const row = linked(); db.prepare('UPDATE products SET name = ? WHERE id = ?').run('Круг змінений', row.product_id!)
    const before = snapshot()
    expect(() => commitReceiving(db, body([{ ...row, product_name: 'Круг з накладної' }]))).toThrow(/RECEIVING_LINE:0:.*назва в картці зараз «Круг змінений», у накладній «Круг з накладної»/)
    expect(snapshot()).toEqual(before)
  })
  it('matches existing exact SKU/barcode without replacing identity and rejects contradictory codes', () => {
    const row = linked(); catalog.saveProduct({ id: randomUUID(), sku: 'OTHER', name: 'Інший', barcode: '00123', qty_on_hand: 0 })
    const before = snapshot(); expect(() => commitReceiving(db, body([line({ barcode: '00123' })]))).toThrow('RECEIVING_LINE:0:'); expect(snapshot()).toEqual(before)
    const saved = commitReceiving(db, body([line({ product_name: 'Назва постачальника' })]))
    expect(saved.items[0].product_id).toBe(row.product_id); expect(catalog.findById(row.product_id!)?.name).toBe('Круг тестовий')
  })
  it('a photo from a line typed as new goes to the recognised card only when the card has none (26.12.2026)', () => {
    const photo = 'https://example.test/line.webp', own = 'https://example.test/own.webp'
    const bySku = catalog.saveProduct({ id: randomUUID(), sku: 'K2-SKU', name: 'Олива за артикулом', qty_on_hand: 0 })
    const byCode = catalog.saveProduct({ id: randomUUID(), sku: 'K2-CODE', barcode: '5906534000019', name: 'Олива за штрихкодом', qty_on_hand: 0 })
    const byName = catalog.saveProduct({ id: randomUUID(), sku: 'K2-NAME', name: 'Олива за назвою', qty_on_hand: 0 })
    const withPhoto = catalog.saveProduct({ id: randomUUID(), sku: 'K2-OWN', name: 'Олива з фото', photo_url: own, qty_on_hand: 0 })
    const saved = commitReceiving(db, body([
      line({ sku: 'K2-SKU', product_name: 'Інша назва в накладній', photo_url: photo }),
      line({ sku: '', barcode: '5906534000019', product_name: 'Назва зі сканера', photo_url: photo }),
      line({ sku: '', product_name: 'Олива за назвою', photo_url: photo }),
      line({ sku: 'K2-OWN', product_name: 'Олива з фото', photo_url: photo }),
    ]))
    expect(saved.items.map((item: { product_id: string }) => item.product_id).sort()).toEqual([bySku.id, byCode.id, byName.id, withPhoto.id].sort())
    const photoOf = (id: string) => (db.prepare('SELECT photo_url FROM products WHERE id=?').get(id) as { photo_url: string | null }).photo_url
    expect([bySku, byCode, byName].map(card => photoOf(card.id))).toEqual([photo, photo, photo])
    expect(photoOf(withPhoto.id)).toBe(own)
    // Решта картки лишається своєю: назву рядка накладна в неї не переносить.
    expect(catalog.findById(bySku.id)?.name).toBe('Олива за артикулом')
  })
  it('does not merge similar names or use a deleted card as an implicit replacement', () => {
    const row = linked(); const saved = commitReceiving(db, body([line({ sku: 'CIRCLE2', product_name: 'Круг тестовий 2' })]))
    expect(saved.items[0].product_id).not.toBe(row.product_id)
    catalog.deleteProduct(row.product_id!); const before = snapshot()
    expect(() => commitReceiving(db, body([row]))).toThrow('Вибраний товар видалено'); expect(snapshot()).toEqual(before)
  })
  it('repeated new lines use one card and sum stock without duplicate cards', () => {
    const saved = commitReceiving(db, body([line({ qty: 2 }), line({ qty: 3 })]))
    expect(saved.items[0].product_id).toBe(saved.items[1].product_id); expect(catalog.findById(saved.items[0].product_id)?.qty_on_hand).toBe(5)
  })
  it('requires explicit review for metadata changes from legacy drafts', () => {
    const row = linked(); delete row.product_base; const before = snapshot()
    expect(() => commitReceiving(db, body([{ ...row, retail_price: 2000 }]))).toThrow('Стара чернетка'); expect(snapshot()).toEqual(before)
    expect(commitReceiving(db, body([row])).status).toBe('posted')
  })
  it.each([NaN, -1, 0, Infinity])('rejects invalid quantity %s without writes', qty => {
    const before = snapshot(); expect(() => commitReceiving(db, body([line({ qty })]))).toThrow(); expect(snapshot()).toEqual(before)
  })
  it('rejects archived Cyrillic SKU aliases instead of resurrecting the deleted card', () => {
    const product = catalog.saveProduct({ id: randomUUID(), name: 'Архів', sku: 'КРУГ', qty_on_hand: 0 })
    catalog.deleteProduct(product.id); const before = snapshot()
    expect(() => commitReceiving(db, body([line({ sku: 'круг', product_name: 'Інший круг' })]))).toThrow('має видалена картка «Архів»')
    expect(snapshot()).toEqual(before)
  })
  it('posts a supplier code left on a cleaned-up duplicate to its single live replacement', () => {
    // Після очищення дублів: стара картка з кодом постачальника видалена, той самий товар живе під іншим артикулом.
    const old = catalog.saveProduct({ id: randomUUID(), name: 'Alloid. Пiстолет продувочный. 2 сменные насадки', sku: 'ПК-003', qty_on_hand: 0 })
    catalog.deleteProduct(old.id)
    const live = catalog.saveProduct({ id: randomUUID(), name: 'Alloid. Пiстолет продувочный. 2 сменные насадки', sku: '87775', retail_price: 19500, qty_on_hand: 2 })
    const saved = commitReceiving(db, body([line({ sku: 'ПК-003', product_name: 'Alloid. Пістолет продувний. ПК-003', qty: 1, purchase_price: 13920, retail_price: 19500 })]))
    expect(saved.items[0].product_id).toBe(live.id)
    expect(catalog.findById(live.id)?.qty_on_hand).toBe(3)
    expect(db.prepare('SELECT deleted_at FROM products WHERE id = ?').get(old.id)).toMatchObject({ deleted_at: expect.any(String) })
  })
  it('rejects missing category before creating any cards', () => {
    const before = snapshot(); expect(() => commitReceiving(db, body([line({ category_id: randomUUID() })]))).toThrow('Категорію видалено'); expect(snapshot()).toEqual(before)
  })
  it('uses genuine additional barcodes and preserves leading zeroes', () => {
    const product = catalog.saveProduct({ id: randomUUID(), sku: 'EXTRA', name: 'Товар з додатковим кодом', additional_barcodes: ['000123'], qty_on_hand: 1 })
    const saved = commitReceiving(db, body([line({ sku: '', barcode: '000123', product_name: 'Імпортований' })]))
    expect(saved.items[0].product_id).toBe(product.id); expect(catalog.findById(product.id)?.qty_on_hand).toBe(99)
  })
  it('does not choose the first of ambiguous identical names', () => {
    catalog.saveProduct({ id: randomUUID(), sku: 'A', name: 'Однакові', qty_on_hand: 0 })
    catalog.saveProduct({ id: randomUUID(), sku: 'B', name: 'Однакові', qty_on_hand: 0 })
    const before = snapshot(); expect(() => commitReceiving(db, body([line({ sku: 'C', product_name: 'Однакові' })]))).toThrow('кілька товарів'); expect(snapshot()).toEqual(before)
  })
  it('keeps cashier receiving access without exposing the operation to read-only staff', () => {
    expect(isDesktopChannelAllowed('desktop:supply:commit-receiving', 'cashier')).toBe(true)
    expect(isDesktopChannelAllowed('desktop:supply:commit-receiving', 'manager')).toBe(true)
    expect(isDesktopChannelAllowed('desktop:supply:commit-receiving', 'sto_viewer')).toBe(false)
    expect(isDesktopChannelAllowed('desktop:supply:commit-receiving', 'tire_worker')).toBe(false)
  })
})
