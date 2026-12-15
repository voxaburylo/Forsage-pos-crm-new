import { beforeEach, describe, expect, it, vi } from 'vitest'

const bridge = vi.hoisted(() => ({ staff: { myRights: vi.fn() }, orders: {
  list: vi.fn(), get: vi.fn(), save: vi.fn(), updateStatus: vi.fn(), updateItemStatus: vi.fn(), setPickupCell: vi.fn(),
} }))
vi.mock('@/lib/desktopBridge', () => ({ desktopBridge: () => bridge }))
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), patch: vi.fn() } }))
vi.mock('@/features/products/productApi', () => ({ requestDesktopSync: vi.fn() }))
import { pickingApi, type EnrichedCustomerOrder } from './pickingApi'
import { queueSupplierArrival } from './queueSupplierArrival'

// 30.11.2026, повторний прохід на копії бази (власник: «це наша основна програма… пройди, прожени все»).
describe('order picking talks to the till', () => {
  beforeEach(() => {
    for (const fn of Object.values(bridge.orders)) fn.mockReset()
    bridge.staff.myRights.mockReset().mockResolvedValue({ order_picking: true })
  })

  it('the pickup cell is saved WITH the order version — without it the till has refused the save since 27.09', async () => {
    bridge.orders.get.mockResolvedValue({ id: 'o1', status: 'in_progress', updated_at: '2026-11-30T19:58:00.000Z', pickup_cell: null, items: [{ id: 'i1' }] })
    await pickingApi.updatePickupCell('o1', 'А-5')
    expect(bridge.orders.save).toHaveBeenCalledWith(expect.objectContaining({ id: 'o1', pickup_cell: 'А-5', expected_updated_at: '2026-11-30T19:58:00.000Z', items: [{ id: 'i1' }] }), 'o1')
    expect(bridge.orders.updateStatus).toHaveBeenCalledWith('o1', 'ready')
  })

  it('a pick goes straight to its order; all orders are re-read only when the screen does not know the order', async () => {
    await pickingApi.pickItem('i1', 'arrived', 'o1')
    expect(bridge.orders.updateItemStatus).toHaveBeenCalledWith('o1', 'i1', 'arrived')
    expect(bridge.orders.list).not.toHaveBeenCalled()
    bridge.orders.list.mockResolvedValue([{ id: 'o9', status: 'ready', items: [{ id: 'i9', source_type: 'warehouse', item_status: 'pending' }] }])
    await pickingApi.pickItem('i9', 'pending')
    expect(bridge.orders.updateItemStatus).toHaveBeenLastCalledWith('o9', 'i9', 'pending')
    await expect(pickingApi.pickItem('missing', 'arrived')).rejects.toThrow('Позицію замовлення не знайдено')
  })

  it('continues from the last warehouse scan version and undoes only a confirmed manual arrival to ordered', async () => {
    const warehouse = { id: 'stock', product_id: 'p1', source_type: 'warehouse', item_status: 'arrived' }
    const supplier = { id: 'part', product_id: null, source_type: 'supplier', item_status: 'ordered', qty: 1 }
    const raw = { id: 'o', updated_at: 'v2', status: 'ordered', items: [warehouse, supplier] }
    bridge.orders.updateItemStatus.mockResolvedValueOnce(raw)
      .mockResolvedValueOnce({ ...raw, updated_at: 'v3', items: [warehouse, { ...supplier, item_status: 'arrived', can_undo_arrival: true }] })
      .mockResolvedValueOnce({ ...raw, updated_at: 'v4' })
    const result = await pickingApi.pickItem('stock', 'arrived', 'o')
    if (!('order' in result && result.order)) throw Error('No order after scan')
    const next = await queueSupplierArrival(result.order, result.order.items[1], 'arrived')
    const reverted = await queueSupplierArrival(next, next.items[1], 'ordered')
    expect(bridge.orders.updateItemStatus.mock.calls).toEqual([
      ['o', 'stock', 'arrived'], ['o', 'part', 'arrived', undefined, 'v2'], ['o', 'part', 'ordered', undefined, 'v3'],
    ])
    expect(reverted.updated_at).toBe('v4')
    expect(bridge.orders.save).not.toHaveBeenCalled()
  })

  it('rejects invoice arrivals, closed orders, replaced lines, services and outdated tills before the first write', async () => {
    const arrival = { id: 'part', source_type: 'supplier', item_status: 'arrived', qty: 1, product_id: 'p' }
    const current = { id: 'o', updated_at: 'v1', status: 'ready', items: [arrival] } as EnrichedCustomerOrder
    for (const flag of [false, undefined]) {
      const line = { ...current.items[0], can_undo_arrival: flag }
      await expect(queueSupplierArrival({ ...current, items: [line] }, line, 'ordered')).rejects.toThrow(/накладною/)
    }
    const manual = { ...current.items[0], can_undo_arrival: true }
    const order = { ...current, items: [manual] }
    await expect(queueSupplierArrival({ ...order, status: 'completed' }, manual, 'ordered')).rejects.toThrow()
    await expect(queueSupplierArrival(order, { ...manual, product_id: 'other' }, 'ordered')).rejects.toThrow()
    const service = { ...manual, item_type: 'service' as const }
    await expect(queueSupplierArrival({ ...order, items: [service] }, service, 'ordered')).rejects.toThrow()
    bridge.staff.myRights.mockResolvedValue({})
    await expect(queueSupplierArrival(order, manual, 'ordered')).rejects.toThrow(/оновленої каси/)
    expect(bridge.orders.updateItemStatus).not.toHaveBeenCalled()
  })
})

describe('the picking queue holds only orders with work left', () => {
  const line = (source_type: string, item_status: string) => ({ source_type, item_status })
  it('a picked order with a pickup cell leaves the queue; without a cell or with something still to arrive it stays', async () => {
    const { inPickingQueue } = await import('./pickingApi')
    const done = [line('warehouse', 'arrived'), line('supplier', 'arrived'), line('supplier', 'canceled')]
    expect(inPickingQueue({ status: 'ready', pickup_cell: 'А-5', items: done })).toBe(false)
    expect(inPickingQueue({ status: 'ready', pickup_cell: '  ', items: done })).toBe(true)
    expect(inPickingQueue({ status: 'ready', pickup_cell: null, items: done })).toBe(true)
    expect(inPickingQueue({ status: 'in_progress', pickup_cell: 'А-5', items: [line('warehouse', 'arrived'), line('supplier', 'ordered')] })).toBe(true)
    // «Нове» без складських товарів збирати нічого — і меню рахує тим самим правилом.
    expect(inPickingQueue({ status: 'new', items: [line('supplier', 'pending')] })).toBe(false)
    expect(inPickingQueue({ status: 'new', items: [line('warehouse', 'pending')] })).toBe(true)
    expect(inPickingQueue({ status: 'lead', items: [line('warehouse', 'pending')] })).toBe(false)
    const { readFileSync } = await import('node:fs')
    const sidebar = readFileSync(new URL('../../components/Sidebar.tsx', import.meta.url), 'utf8')
    expect(sidebar).toContain('filter((order: any) => inPickingQueue(order)).length')
    // Число в меню рахує сама каса тим самим правилом (дешевий COUNT), а не читанням усіх замовлень.
    expect(sidebar).toContain('local.count({ statuses: PICKING_STATUSES, picking: true })')
    expect(sidebar).not.toContain('local.count({ statuses: PICKING_STATUSES })')
  })
})
