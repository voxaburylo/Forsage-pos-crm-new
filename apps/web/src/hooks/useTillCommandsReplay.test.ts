import { beforeEach, describe, expect, it, vi } from 'vitest'

const post = vi.fn()
const create = vi.fn()
const update = vi.fn()
const get = vi.fn()
const cancel = vi.fn()
const quickCreate = vi.fn()

vi.mock('@/lib/api', () => ({ api: { post: (...args: unknown[]) => post(...args), get: vi.fn() } }))
vi.mock('@/features/orders/orderApi', () => ({ orderApi: {
  create: (...args: unknown[]) => create(...args), update: (...args: unknown[]) => update(...args),
  get: (...args: unknown[]) => get(...args), cancel: (...args: unknown[]) => cancel(...args),
} }))
vi.mock('@/features/customers/customerApi', () => ({ customerApi: { quickCreate: (...args: unknown[]) => quickCreate(...args) } }))

import { claimTillCommands } from './useTillCommands'
import { orderSavedByCommand } from '@/features/tillCommands/tillOrderReplay'

// 11.12.2026 (перевірка вкладки замовлень): каса зберегла замовлення з телефона, а відповідь до сервера не дійшла.
// Сервер віддає ту саму команду ще раз. Для замовлення на кілька авто і для дозамовлення каса відповідала
// «Повтор створення замовлення містить інші дані» — телефон бачив «не створено», і замовлення надсилали вдруге.
const OPERATION = 'op-1234567890abcdef'
const ORDER_ID = '11111111-2222-4333-8444-555555555555'
const twoCars = {
  customer_phone: '0671234567', customer_name: 'Степан', car_make: 'Renault',
  cars: [{ car: 'VW Golf 2008', vin: 'WVWZZZ1KZ8W000123' }],
  items: [{ name: 'Фільтр', qty: 1, sell_price: 36500, buy_price: 25000, car_no: 1 }, { name: 'Колодки', qty: 1, sell_price: 98500, buy_price: 70000, car_no: 2 }],
}
const savedOrder = { id: ORDER_ID, order_number: 261, total_amount: 135000, status: 'new' }

type Outcome = { status: string; result?: Record<string, unknown> | null; error?: string | null }

async function run(command: { command: string; payload: unknown }, lookup?: (operationId: string, orderId?: string) => Promise<unknown>): Promise<Outcome> {
  let outcome: Outcome | null = null
  post.mockImplementation(async (url: string, body: { outcome?: Outcome }) => {
    if (url.endsWith('/claim')) return { data: [{ id: 'command-1', operation_id: OPERATION, ...command }] }
    outcome = body.outcome ?? null
    return {}
  })
  const bridge = { catalog: { findById: vi.fn(async () => null) }, ...(lookup ? { orders: { getSaveResult: lookup } } : {}) }
  await claimTillCommands({ bridge: bridge as never, deviceId: 'till-1' })
  if (!outcome) throw new Error('the till sent no answer')
  return outcome
}

beforeEach(() => {
  for (const mock of [post, create, update, get, cancel, quickCreate]) mock.mockReset()
  quickCreate.mockResolvedValue({ data: { id: 'customer-1' } })
  create.mockResolvedValue({ data: savedOrder })
  update.mockResolvedValue({ data: savedOrder })
  get.mockResolvedValue({ data: { id: ORDER_ID, status: 'new', updated_at: '2026-12-11T08:00:00.000Z', comment: '', items: [] } })
})

describe('a repeated order command returns the order the till already saved', () => {
  it('a new command: the till asks its base, finds nothing and creates the order once', async () => {
    const lookup = vi.fn(async () => null)
    const outcome = await run({ command: 'order.save', payload: twoCars }, lookup)
    expect(lookup.mock.calls[0][0]).toBe(OPERATION)
    expect(lookup.mock.calls[0][1]).toBeUndefined()
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0].operation_id).toBe(OPERATION)
    expect(outcome).toMatchObject({ status: 'done', result: { order_id: ORDER_ID, order_number: 261, total_amount: 135000 } })
  })

  it('the same two-car command again: no second order, no second customer, the same answer', async () => {
    const outcome = await run({ command: 'order.save', payload: twoCars }, async () => savedOrder)
    expect(create).not.toHaveBeenCalled()
    expect(quickCreate).not.toHaveBeenCalled()
    expect(outcome).toMatchObject({ status: 'done', result: { order_id: ORDER_ID, order_number: 261, total_amount: 135000 } })
  })

  it('a site order canceled on the site: the repeat cancels it only if the first run did not get that far', async () => {
    const siteCanceled = { ...twoCars, source: 'site', canceled: true }
    await run({ command: 'order.save', payload: siteCanceled }, async () => ({ ...savedOrder, status: 'canceled' }))
    expect(cancel).not.toHaveBeenCalled()
    await run({ command: 'order.save', payload: siteCanceled }, async () => ({ ...savedOrder, status: 'lead' }))
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(create).not.toHaveBeenCalled()
  })

  it('the saved order was deleted meanwhile: the command is refused, nothing new is written', async () => {
    const outcome = await run({ command: 'order.save', payload: twoCars }, async () => { throw new Error('Раніше збережене замовлення видалене. Новий запис автоматично не створюється.') })
    expect(create).not.toHaveBeenCalled()
    expect(outcome.status).toBe('failed')
    expect(outcome.error).toContain('видалене')
  })

  it('adding to an open order: the repeat adds nothing and is not refused', async () => {
    const append = { order_id: ORDER_ID, items: [{ name: 'Свічка', qty: 4, sell_price: 12000, buy_price: 8000 }] }
    const lookup = vi.fn(async () => savedOrder)
    const outcome = await run({ command: 'order.append', payload: append }, lookup)
    expect(lookup).toHaveBeenCalledWith(OPERATION, ORDER_ID)
    expect(update).not.toHaveBeenCalled()
    expect(outcome).toMatchObject({ status: 'done', result: { order_id: ORDER_ID, order_number: 261, added: 1 } })
  })

  it('adding to an open order the first time still writes the new lines once', async () => {
    const append = { order_id: ORDER_ID, items: [{ name: 'Свічка', qty: 4, sell_price: 12000, buy_price: 8000 }] }
    const outcome = await run({ command: 'order.append', payload: append }, async () => null)
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0][0]).toBe(ORDER_ID)
    expect(outcome.status).toBe('done')
  })

  it('a till build without the lookup works as before', async () => {
    const outcome = await run({ command: 'order.save', payload: twoCars })
    expect(create).toHaveBeenCalledTimes(1)
    expect(outcome.status).toBe('done')
    expect(await orderSavedByCommand(undefined, OPERATION)).toBeNull()
  })
})
