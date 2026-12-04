import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { EnrichedOrderItem } from './pickingApi'
import { countAfterScan, countLabel, findPickLine, unitsToScan } from './pickingCount'
import { exactScanProducts } from './pickingScan'

const item = (over: Partial<EnrichedOrderItem>): EnrichedOrderItem => ({ id: 'i1', order_id: 'o1', name: 'Фільтр масляний s', sku: 'W79', product_id: 'p1', supplier_id: null,
  source_type: 'warehouse', item_status: 'pending', buy_price: 0, sell_price: 0, qty: 1, expected_date: null, storage_bin: 'A-5', ...over })

// 30.11.2026 (власник: «мені все подобається з цього списку»): збірка одного замовлення сканером.
describe('picking one order with a scanner', () => {
  const cards = [{ id: 'p1', sku: 'W79', barcode: '4011558700508', additional_barcodes: ['2000998780791'] }, { id: 'p2', sku: 'OC-100', barcode: '4009026000014' }]

  it('a barcode from the box finds the line through the card; before, only the article was compared', () => {
    const items = [item({}), item({ id: 'i2', product_id: 'p2', sku: 'OC-100', name: 'Фільтр Knecht s' })]
    // Штрихкод з артикулом не збігається — старе порівняння казало «не знайдено».
    expect(items.some(line => line.sku === '4011558700508')).toBe(false)
    expect(findPickLine(items, '4011558700508', exactScanProducts('4011558700508', cards))).toMatchObject({ kind: 'line', item: { id: 'i1' } })
    expect(findPickLine(items, '2000998780791', exactScanProducts('2000998780791', cards))).toMatchObject({ kind: 'line', item: { id: 'i1' } })
    expect(findPickLine(items, '4009026000014', exactScanProducts('4009026000014', cards))).toMatchObject({ kind: 'line', item: { id: 'i2' } })
    // Артикул, як і раніше, теж годиться — і в будь-якому написанні.
    expect(findPickLine(items, 'oc 100', [])).toMatchObject({ kind: 'line', item: { id: 'i2' } })
  })

  it('never guesses: a foreign code, a short code, a supplier line or a cancelled line give nothing', () => {
    const items = [item({}), item({ id: 's', source_type: 'supplier', sku: 'SUP-1', product_id: null }), item({ id: 'c', sku: 'X-9', product_id: 'p9', item_status: 'canceled' })]
    expect(findPickLine(items, '4820000000001', [])).toEqual({ kind: 'unknown' })
    expect(findPickLine(items, 'W7', ['p1'])).toEqual({ kind: 'unknown' })
    expect(findPickLine(items, 'SUP-1', [])).toEqual({ kind: 'unknown' })
    expect(findPickLine(items, 'X-9', ['p9'])).toEqual({ kind: 'unknown' })
    expect(findPickLine(items, 'W790', [])).toEqual({ kind: 'unknown' })
  })

  it('a line already picked is named as such; the same goods on two lines go to the one still open', () => {
    const done = item({ item_status: 'arrived' })
    expect(findPickLine([done], 'W79', [])).toMatchObject({ kind: 'already', item: { id: 'i1' } })
    expect(findPickLine([done, item({ id: 'i2' })], 'W79', [])).toMatchObject({ kind: 'line', item: { id: 'i2' } })
  })

  // 04.12.2026: «Підвʼяжи штрихкоди до товарів… збирати замовлення за штрихкодами».
  it('a factory code unknown to our cards finds the line through the supplier article or the card linked to it', () => {
    // Картка на наклейці має внутрішній код — заводського з коробки в ній немає.
    const items = [item({ product_id: 'p7', sku: 'W 79 s' }), item({ id: 'i2', product_id: 'p8', sku: 'OC-100' })]
    expect(findPickLine(items, '4011558700508', [])).toEqual({ kind: 'unknown' })
    expect(findPickLine(items, '4011558700508', [], ['W79S'])).toMatchObject({ kind: 'line', item: { id: 'i1' } })
    expect(findPickLine(items, '4011558700508', ['p8'], [])).toMatchObject({ kind: 'line', item: { id: 'i2' } })
    // Номер постачальника пишеться як завгодно — порівнюється без знаків.
    expect(findPickLine(items, '4011558700508', [], ['oc 100'])).toMatchObject({ kind: 'line', item: { id: 'i2' } })
    expect(findPickLine(items, '4011558700508', [], ['W7'])).toEqual({ kind: 'unknown' })
  })

  it('every scan is one piece; the line is complete only when the whole quantity is counted', () => {
    const four = item({ qty: 4 })
    expect(countAfterScan(four, {})).toEqual({ count: 1, need: 4, complete: false })
    expect(countAfterScan(four, { i1: 2 })).toEqual({ count: 3, need: 4, complete: false })
    expect(countAfterScan(four, { i1: 3 })).toEqual({ count: 4, need: 4, complete: true })
    expect(countAfterScan(four, { i1: 9 })).toEqual({ count: 4, need: 4, complete: true })
    expect(countAfterScan(item({}), {})).toEqual({ count: 1, need: 1, complete: true })
    // Дробова кількість (0,5 л) — один скан; 2,5 — три.
    expect([unitsToScan(0.5), unitsToScan(1), unitsToScan(2.5), unitsToScan(Number.NaN)]).toEqual([1, 1, 3, 1])
    expect(countLabel(four, { i1: 2 })).toBe('Відскановано 2 з 4')
    expect(countLabel(four, {})).toBe('')
    expect(countLabel(item({}), { i1: 1 })).toBe('')
    expect(countLabel(item({ qty: 4, item_status: 'arrived' }), { i1: 4 })).toBe('')
  })

  it('the screen uses it: barcode search, camera icon, photos, a dialog of the program instead of the browser one', () => {
    const read = (name: string) => readFileSync(new URL('./' + name, import.meta.url), 'utf8')
    const page = read('WarehousePicking.tsx')
    expect(page).toContain('const ids = exactScanProducts(scanned, found)')
    expect(page).toContain('let result = findPickLine(order.items, scanned, ids)')
    // 04.12.2026: немає прямого збігу — заводський код через базу постачальників, на свіжому замовленні.
    expect(page).toContain('const factory = await lookupFactoryBarcode(scanned)')
    expect(page).toContain('findPickLine(orderRef.current.items, scanned, [...ids, ...factory.productIds], factory.articleCodes)')
    // Сканер шле коди один за одним: поле звільняється одразу, коди обробляються чергою.
    expect(page).toContain('scanQueue.current = scanQueue.current.then(() => processScan(scanned))')
    expect(page).toContain("pickingApi.pickItem(item.id, newStatus, currentOrder.id)")
    expect(page).toContain('if (progress.complete) await handlePickItem(result.item, true)')
    expect(page).toContain('data-scan-field')
    expect(page).toContain('<LiveCameraButton')
    expect(page).toContain('<ConfirmDialog open={pickAllOpen}')
    expect(page).not.toContain('window.confirm')
    const list = read('PickingWarehouseItems.tsx')
    expect(list).toContain('data-picking-photo')
    // Кнопка під палець: не нижча за 48 пікселів і на вузькому екрані — на всю ширину.
    expect(list).toContain('min-h-12 w-full')
    expect(list).toContain('sm:w-auto')
  })
})
