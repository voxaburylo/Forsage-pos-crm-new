import { beforeEach, describe, expect, it, vi } from 'vitest'

const bridge = vi.hoisted(() => ({ orders: {
  list: vi.fn(), get: vi.fn(), save: vi.fn(), updateStatus: vi.fn(), updateItemStatus: vi.fn(),
} }))
vi.mock('@/lib/desktopBridge', () => ({ desktopBridge: () => bridge }))
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), patch: vi.fn() } }))
vi.mock('@/features/products/productApi', () => ({ requestDesktopSync: vi.fn() }))
import { pickingApi } from './pickingApi'

// 30.11.2026, повторний прохід на копії бази (власник: «це наша основна програма… пройди, прожени все»).
describe('order picking talks to the till', () => {
  beforeEach(() => { for (const fn of Object.values(bridge.orders)) fn.mockReset() })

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
