import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { applyStatusToItems } from './orderStatusItems'

// 12.12.2026 (власник, картка №50: «одна кнопка на всю накладну, але вона не працює»).
describe('order status from the card marks the lines too', () => {
  const order = (items: Array<{ item_status: string; source_type?: string }>, status = 'new') =>
    ({ id: 'o1', status, items: items.map((item, i) => ({ id: 'i' + i, ...item })) })
  const api = () => {
    const calls: string[] = []
    return { calls, updateItemStatus: async (orderId: string, itemId: string, status: string) => { calls.push(`${orderId}/${itemId}=${status}`) }, bulkArrival: async (ids: string[]) => { calls.push('arrived:' + ids.join(',')) } }
  }

  it('«Замовлено» marks every line still to order, but not the stock lines', async () => {
    const fake = api()
    const result = await applyStatusToItems(order([{ item_status: 'pending', source_type: 'supplier' }, { item_status: 'pending', source_type: 'supplier' }, { item_status: 'pending', source_type: 'warehouse' }]), 'ordered', fake)
    expect(result).toEqual({ ok: true, message: 'Замовлено постачальнику: 2 поз.' })
    expect(fake.calls).toEqual(['o1/i0=ordered', 'o1/i1=ordered'])
  })

  it('«Прибуло» marks the ordered lines in one go', async () => {
    const fake = api()
    const result = await applyStatusToItems(order([{ item_status: 'ordered', source_type: 'supplier' }, { item_status: 'ordered', source_type: 'supplier' }]), 'arrived', fake)
    expect(result).toEqual({ ok: true, message: 'Приїхало: 2 поз.' })
    expect(fake.calls).toEqual(['arrived:i0,i1'])
  })

  it('nothing to mark or another status — the order status changes the old way', async () => {
    const fake = api()
    expect(await applyStatusToItems(order([{ item_status: 'ordered', source_type: 'supplier' }]), 'ordered', fake)).toBeNull()
    expect(await applyStatusToItems(order([{ item_status: 'pending', source_type: 'supplier' }]), 'called', fake)).toBeNull()
    expect(fake.calls).toEqual([])
  })

  it('a failed line is reported, the rest are still marked', async () => {
    let n = 0
    const result = await applyStatusToItems(order([{ item_status: 'pending', source_type: 'supplier' }, { item_status: 'pending', source_type: 'supplier' }]), 'ordered',
      { updateItemStatus: async () => { if (n++ === 0) throw new Error('offline') }, bulkArrival: async () => {} })
    expect(result).toEqual({ ok: false, message: 'Відмічено 1, не вдалося 1 — спробуйте ще раз' })
  })

  it('the card and the list row use it', () => {
    expect(readFileSync(new URL('./OrderDetailPage.tsx', import.meta.url), 'utf8')).toContain('await applyStatusToItems(order, status, {')
    expect(readFileSync(new URL('./OrdersTable.tsx', import.meta.url), 'utf8')).toContain('await applyStatusToItems(order, action, {')
  })
})
