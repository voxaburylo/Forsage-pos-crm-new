import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { InlinePickingItems } from './InlinePickingItems'
import { arrivalLocked, SupplierArrivalToggle } from './SupplierArrivalToggle'
import { pickingApi, type EnrichedCustomerOrder as Order, type EnrichedOrderItem as Item } from './pickingApi'
import { inlineScan, pickingOpen, pickingSummary } from './inlinePickingModel'
import { lookupStockLine } from './useInlinePicking'
import { restoreCounts, saveCounts } from './pickingCount'

const mock = vi.hoisted(() => ({
  search: vi.fn(), factory: vi.fn(), patch: vi.fn(), sync: vi.fn(), save: vi.fn(),
  updateItemStatus: vi.fn(), setPickupCell: vi.fn(), bridge: vi.fn(),
}))
vi.mock('@/lib/desktopBridge', () => ({ desktopBridge: mock.bridge }))
vi.mock('@/lib/api', () => ({ api: { patch: mock.patch } }))
vi.mock('@/features/products/productApi', () => ({ productApi: { search: mock.search }, requestDesktopSync: mock.sync }))
vi.mock('./factoryBarcode', () => ({ lookupFactoryBarcode: mock.factory, rememberFactoryCode: vi.fn() }))

function item(changes: Partial<Item> = {}): Item {
  return { id: 'l1', order_id: 'o1', name: 'Фільтр s', sku: 'W 79-s', qty: 4, product_id: 'p1', supplier_id: null,
    item_type: 'product', source_type: 'warehouse', item_status: 'pending', storage_bin: 'A-21', buy_price: 1000,
    sell_price: 2000, expected_date: null, ...changes }
}
function order(items: Item[], changes: Partial<Order> = {}): Order {
  return { id: 'o1', status: 'ready', updated_at: 'v1', items, ...changes } as Order
}
const service = item({ id: 'work', item_type: 'service', name: 'Заміна фільтра', storage_bin: null })
const supplier = item({ id: 'supplier', source_type: 'supplier', item_status: 'ordered', product_id: 'p2', sku: 'SS123' })
const picked = item({ item_status: 'arrived' })
const render = (value: Order, disabled = false) => renderToStaticMarkup(<InlinePickingItems
  order={value} onBusy={vi.fn()} disabled={disabled} onRefresh={vi.fn()} />)

beforeEach(() => {
  vi.resetAllMocks()
  mock.bridge.mockReturnValue({ orders: { updateItemStatus: mock.updateItemStatus, setPickupCell: mock.setPickupCell, save: mock.save } })
})
afterEach(() => vi.unstubAllGlobals())

describe('inline picking in the order list', () => {
  it('distinguishes a reserved part from a physical pick and renders a single scanner, shelf and quantity', () => {
    const mixed = order([item(), supplier, service, item({ id: 'c', item_status: 'canceled' })])
    expect(pickingSummary(mixed)).toMatchObject({ total: 2, picked: 0, ready: false })
    const html = render(mixed)
    expect(html.match(/data-picking-scan/g)).toHaveLength(1)
    expect(html.match(/data-picking-toggle/g)).toHaveLength(1)
    expect(html.replace(/<[^>]+>/g, '')).toContain('Готово 0 з 2')
    for (const text of ['W 79-s', '4 шт.', 'Полиця A-21', 'Послуга', 'Чекаємо', 'Приїхало', 'data-picking-arrival="supplier"'])
      expect(html).toContain(text)
    expect(html).not.toContain('data-picking-cell')
    expect(html).not.toContain('Видати')
  })
  it('shows the pickup cell on the first physical receipt without marking a partial order ready', () => {
    const half = order([picked,supplier])
    expect(pickingSummary(half)).toMatchObject({canStore:true,ready:false})
    expect(render(half)).toContain('data-picking-cell')
    const receipt = order([{...supplier,partial_received_qty:1}])
    expect(pickingSummary(receipt)).toMatchObject({canStore:true,ready:false,picked:0})
    expect(render(receipt)).toContain('Приїхало 1 з 4 шт.')
    expect(render(receipt).replace(/<[^>]+>/g, '')).toContain('Готових позицій 0 з 1')
    expect(render(receipt)).toContain('data-picking-cell')
  })
  it.each([null, 'p2'])('allows a manual arrival and reversal with card %s, but requires a card for pickup', async product_id => {
    const waiting = { ...supplier, product_id }
    const arrived = item({ ...waiting, item_status: 'arrived', can_undo_arrival: true })
    const pending = order([waiting])
    const before = render(pending)
    expect(before.match(/data-picking-arrival=/g)).toHaveLength(1)
    expect(before).toContain('role="switch" aria-checked="false"')
    expect(before).not.toContain('Надійшло')
    expect(before).not.toContain('data-picking-cell')
    mock.updateItemStatus.mockResolvedValueOnce(order([arrived], { updated_at: 'v2' }))
    const next = await pickingApi.pickVersioned(pending, waiting.id, 'arrived')
    const after = render(next)
    expect(after).toContain('role="switch" aria-checked="true"')
    expect(after).not.toContain(arrivalLocked)
    expect(after.includes('data-picking-cell')).toBe(Boolean(product_id))
    expect(after.includes('Без картки товару')).toBe(!product_id)
    mock.updateItemStatus.mockResolvedValueOnce(order([waiting], { updated_at: 'v3' }))
    await expect(pickingApi.pickVersioned(next, arrived.id, 'ordered')).resolves.toMatchObject({ updated_at: 'v3' })
    expect(mock.updateItemStatus.mock.calls).toEqual([
      ['o1', 'supplier', 'arrived', undefined, 'v1'],
      ['o1', 'supplier', 'ordered', undefined, 'v2'],
    ])
  })
  it.each([false, undefined])('disables reversing an invoice or unverified arrival (can_undo_arrival=%s)', can_undo_arrival => {
    const html = render(order([item({ ...supplier, item_status: 'arrived', can_undo_arrival })]))
    expect(html).toContain('data-picking-arrival-locked="supplier"')
    expect(html).not.toContain('role="switch"')
    expect(html).toContain('group-focus-within/arrival:inline')
    expect(html).toContain('aria-describedby=')
    expect(html).toContain(arrivalLocked)
  })
  it('shows no arrival switch for warehouse stock, services, unplaced orders, returns or cancelled positions', () => {
    for (const row of [item(), item({ ...supplier, item_type: 'service' }),
      ...(['pending', 'returned', 'handed', 'canceled'] as const).map(item_status => item({ ...supplier, item_status }))]) {
      expect(renderToStaticMarkup(<SupplierArrivalToggle item={row} onChange={vi.fn()} />)).toBe('')
    }
    expect(render(order([supplier]), true)).toMatch(/data-picking-arrival="supplier"[^>]*disabled/)
  })
  it('leaves the cell optional, does not pick a service or a cancelled item and can undo a pick', () => {
    const html = render(order([picked, service, item({ id: 'c', item_status: 'canceled' })]))
    expect(html).toContain('Скасувати збірку')
    expect(html).toContain('data-picking-cell')
    expect(html).toContain('Необов’язково')
    expect(html).not.toContain('data-picking-save-cell')
    const work = render(order([service]))
    expect(work).not.toMatch(/data-picking-(cell|toggle|scan|arrival)/)
    expect(render(order([item({ ...picked, product_id: null })]))).toContain('Без картки товару')
    expect(render(order([item({ ...picked, product_id: null })]))).not.toContain('data-picking-cell')
    expect(render(order([picked]), true)).toMatch(/data-picking-toggle="l1"[^>]*disabled/)
  })
  it.each([
    order([picked], { sale_id: 's' }), order([item()], { status: 'completed' }), order([item({ is_draft_note: true })]),
    order([item()], { status: 'lead' }), order([supplier], { status: 'archived' }),
    order([item()], { updated_at: '' }), order([item()], { lan_sync: { state: 'cached', message: 'Офлайн' } }),
    order([item(), item({ id: 'old', item_status: 'handed' })]), order([item(), item({ id: 'old', item_status: 'returned' })]),
  ])('keeps terminal, draft and unconfirmed orders read-only ($status)', value => {
    expect(pickingOpen(value)).toBe(false)
    expect(render(value)).not.toMatch(/data-picking-(cell|toggle|scan|arrival)/)
  })
  it('resumes a partial count only for the same open order line, quantity, SKU and card', () => {
    const db = new Map<string, string>()
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => db.get(key), setItem: (key: string, value: string) => db.set(key, value),
      removeItem: (key: string) => db.delete(key) })
    const value = order([item(), supplier, service])
    saveCounts(value, { l1: 2, supplier: 1, work: 1 })
    expect(restoreCounts(value)).toEqual({ l1: 2 })
    expect(render(value)).toContain('Відскановано 2 з 4')
    for (const changed of [picked, item({ qty: 5 }), item({ product_id: 'p2' }), item({ sku: 'other' }), item({ id: 'l2' })])
      expect(restoreCounts(order([changed]))).toEqual({})
    expect(restoreCounts(order([item()], { id: 'other' }))).toEqual({})
    saveCounts(value, { l1: 4 })
    expect(db.size).toBe(0)
  })
  it('excludes supplier arrivals, services, ambiguous codes and foreign barcodes even if a SKU resembles them', () => {
    expect(inlineScan([supplier, service], 'SS123', ['p2'])).toEqual({ kind: 'unknown' })
    expect(inlineScan([item()], 'W79s', ['foreign'])).toEqual({ kind: 'unknown' })
    expect(inlineScan([item()], 'W79s', ['p1', 'other'])).toEqual({ kind: 'ambiguous' })
    expect(inlineScan([item(), item({ id: 'l2', product_id: 'other' })], 'W79s', [])).toEqual({ kind: 'ambiguous' })
    expect(inlineScan([picked, item({ id: 'l2' })], 'W79s', [])).toMatchObject({ kind: 'line', item: { id: 'l2' } })
  })
  it('matches extra card barcodes and supplier articles only on exact matches, and reports search failures', async () => {
    mock.search.mockResolvedValueOnce({ data: [{ id: 'p1', additional_barcodes: ['4820000000012'] }] })
    await expect(lookupStockLine([item()], '4820000000012')).resolves.toMatchObject({ item: { id: 'l1' } })
    expect(mock.factory).not.toHaveBeenCalled()
    mock.search.mockResolvedValue({ data: [] })
    mock.factory.mockResolvedValueOnce({ productIds: [], articleCodes: ['W79S'] })
    await expect(lookupStockLine([item()], '4820000000012')).resolves.toMatchObject({ item: { id: 'l1' } })
    await expect(lookupStockLine([picked], 'W79s')).rejects.toThrow(/Уже зібрано/)
    mock.search.mockRejectedValueOnce(Error('Немає зв’язку'))
    await expect(lookupStockLine([item()], 'W79s')).rejects.toThrow(/зв’язку/)
    expect(mock.updateItemStatus).not.toHaveBeenCalled()
  })
  it('passes each acknowledged version to the next write and keeps notification status when saving a cell', async () => {
    const current = order([item()])
    mock.updateItemStatus.mockResolvedValue(order([picked], { updated_at: 'v2', status: 'called' }))
    mock.setPickupCell.mockResolvedValue(order([picked], { updated_at: 'v3', status: 'called', pickup_cell: 'А-21' }))
    const ready = await pickingApi.pickVersioned(current, 'l1', 'arrived')
    expect(mock.updateItemStatus).toHaveBeenCalledWith('o1', 'l1', 'arrived', undefined, 'v1')
    await expect(pickingApi.setVersionedCell(ready, ' А-21 ')).resolves.toMatchObject({ updated_at: 'v3', status: 'called' })
    expect(mock.setPickupCell).toHaveBeenCalledWith('o1', 'А-21', 'v2')
    expect(mock.save).not.toHaveBeenCalled()
    expect(mock.sync).toHaveBeenCalledTimes(2)
  })
  it('never falls back to a full edit, cloud PATCH or an unversioned write on an old till', async () => {
    mock.bridge.mockReturnValue({ orders: { updateItemStatus: mock.updateItemStatus, save: mock.save } })
    await expect(pickingApi.pickVersioned(order([item()]), 'l1', 'arrived')).rejects.toThrow(/оновленою касою/)
    await expect(pickingApi.setVersionedCell(order([picked]), 'A-5')).rejects.toThrow(/оновленою касою/)
    expect(mock.patch).not.toHaveBeenCalled()
    expect(mock.save).not.toHaveBeenCalled()
    expect(mock.updateItemStatus).not.toHaveBeenCalled()
  })
  it('does not count a stale, mismatched or negative confirmation as a successful pick', async () => {
    for (const invalid of [null, order([picked]), order([picked], { id: 'o2', updated_at: 'v2' }), order([item()], { updated_at: 'v2' })]) {
      mock.updateItemStatus.mockResolvedValueOnce(invalid)
      await expect(pickingApi.pickVersioned(order([item()]), 'l1', 'arrived')).rejects.toThrow()
    }
    expect(mock.sync).not.toHaveBeenCalled()
  })
})
