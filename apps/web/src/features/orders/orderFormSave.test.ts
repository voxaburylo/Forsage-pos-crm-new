import { describe, expect, it, vi } from 'vitest'
import { saveOrderForm } from './orderFormSave'
import type { CustomerOrder } from './orderApi'

function setup(status: CustomerOrder['status'] = 'lead') {
  const order = { id: 'order-1', status } as CustomerOrder
  const writer = { create: vi.fn().mockResolvedValue({ data: order }), update: vi.fn().mockResolvedValue({ data: order }), updateStatus: vi.fn().mockResolvedValue({ data: order }) }
  return { writer, order, persisted: vi.fn() }
}
describe('saving and registering an order', () => {
  it('keeps an offline order as a pending draft without advancing status or reserving', async () => {
    const { writer, order, persisted } = setup()
    order.lan_sync = { state: 'pending', message: 'Очікує передавання' }
    const result = await saveOrderForm(writer, { items: [] }, { activate: true, onPersisted: persisted })
    expect(result.order.lan_sync?.state).toBe('pending')
    expect(persisted).toHaveBeenCalledWith(order)
    expect(writer.updateStatus).not.toHaveBeenCalled()
  })
  it('saves drafts without marking them ordered at a supplier', async () => {
    const { writer, persisted } = setup()
    const result = await saveOrderForm(writer, { items: [] }, { activate: false, onPersisted: persisted })
    expect(result.activationError).toBeNull()
    expect(writer.updateStatus).not.toHaveBeenCalled()
    expect(persisted).toHaveBeenCalledOnce()
  })
  it('registers a new customer order, not a supplier purchase', async () => {
    const { writer, persisted } = setup()
    await saveOrderForm(writer, { items: [] }, { activate: true, onPersisted: persisted })
    expect(writer.updateStatus).toHaveBeenCalledWith('order-1', 'new')
  })
  // 28.11.2026: чернетка не бронює — «Оформити» нового бланка просить оформлене замовлення одразу (і через чергу ПК менеджера).
  it('a new form registered at once asks for a registered order; a draft and an edit do not', async () => {
    const { writer, persisted } = setup()
    await saveOrderForm(writer, { items: [] }, { activate: true, onPersisted: persisted })
    expect(writer.create).toHaveBeenLastCalledWith({ items: [], initial_status: 'new' })
    await saveOrderForm(writer, { items: [] }, { activate: false, onPersisted: persisted })
    expect(writer.create).toHaveBeenLastCalledWith({ items: [] })
    await saveOrderForm(writer, { items: [] }, { id: 'order-1', version: 'v1', activate: true, onPersisted: persisted })
    expect(writer.update).toHaveBeenLastCalledWith('order-1', { items: [], expected_updated_at: 'v1' }, { registerOnDelivery: true })
    await saveOrderForm(writer, { items: [] }, { id: 'order-1', version: 'v2', activate: false, onPersisted: persisted })
    expect(writer.update).toHaveBeenLastCalledWith('order-1', { items: [], expected_updated_at: 'v2' })
  })
  // 29.11.2026: веб оновлюється раніше за касу — стара каса не знає стану 'new'; тоді оформлюємо по-старому, двома кроками.
  it('an older till that refuses the new initial status still gets the order: created as before, then registered', async () => {
    const { writer, persisted } = setup()
    writer.create.mockRejectedValueOnce(new Error('Некоректний початковий стан замовлення'))
    const result = await saveOrderForm(writer, { items: [], comment: 'клієнт s' }, { activate: true, onPersisted: persisted })
    expect(writer.create).toHaveBeenCalledTimes(2)
    expect(writer.create).toHaveBeenLastCalledWith({ items: [], comment: 'клієнт s' })
    expect(writer.updateStatus).toHaveBeenCalledWith('order-1', 'new')
    expect(result.activationError).toBeNull()
  })
  it('any other refusal is shown as it is, without a second attempt', async () => {
    const { writer, persisted } = setup()
    writer.create.mockRejectedValueOnce(new Error('Недостатньо товару'))
    await expect(saveOrderForm(writer, { items: [] }, { activate: true, onPersisted: persisted })).rejects.toThrow(/Недостатньо/)
    expect(writer.create).toHaveBeenCalledOnce()
    expect(persisted).not.toHaveBeenCalled()
  })
  it('returns the saved order plus activation error, never retries CREATE', async () => {
    const { writer, order, persisted } = setup()
    const error = new Error('reserve conflict')
    writer.updateStatus.mockRejectedValue(error)
    const result = await saveOrderForm(writer, { items: [] }, { activate: true, onPersisted: persisted })
    expect(result).toEqual({ order, activationError: error })
    expect(writer.create).toHaveBeenCalledOnce()
    expect(persisted).toHaveBeenCalledWith(order)
    expect(persisted.mock.invocationCallOrder[0]).toBeLessThan(writer.updateStatus.mock.invocationCallOrder[0])
  })
  it('preserves backup on failed persistence', async () => {
    const { writer, persisted } = setup()
    writer.create.mockRejectedValue(new Error('write failed'))
    await expect(saveOrderForm(writer, { items: [] }, { activate: true, onPersisted: persisted })).rejects.toThrow('write failed')
    expect(persisted).not.toHaveBeenCalled()
    expect(writer.updateStatus).not.toHaveBeenCalled()
  })
  it('passes the original version on edit and does not downgrade a ready order', async () => {
    const { writer, persisted } = setup('ready')
    await saveOrderForm(writer, { items: [] }, { id: 'order-1', version: 'original', activate: true, onPersisted: persisted })
    expect(writer.update).toHaveBeenCalledWith('order-1', { items: [], expected_updated_at: 'original' }, { registerOnDelivery: true })
    expect(writer.create).not.toHaveBeenCalled()
    expect(writer.updateStatus).not.toHaveBeenCalled()
  })
})
