import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { itemReadyToHandOver, orderStatusAfterSave, orderStatusFromItems } from '../src/repositories/orders/orderItemReadiness'

// Правило живе в трьох місцях (каса, сервер, екрани) — код під шапкою має бути однаковий до символу.
describe('one readiness rule in three places', () => {
  const body = (relative: string) => {
    const text = readFileSync(new URL(relative, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
    return text.slice(text.indexOf('export interface ReadinessItem'))
  }
  it('the server and the screens carry the same code as the till', () => {
    const till = body('../src/repositories/orders/orderItemReadiness.ts')
    expect(till.length).toBeGreaterThan(1500)
    expect(body('../../../server/src/services/sync/orderReadiness.ts')).toBe(till)
    expect(body('../../web/src/features/orders/orderReadiness.ts')).toBe(till)
  })
  it('the server recalculates the order status with that rule', () => {
    const handlers = readFileSync(new URL('../../../server/src/services/sync/orderHandlers.ts', import.meta.url), 'utf8')
    expect(handlers).toContain("const nextStatus = orderStatusFromItems(String(currentStatus.rows[0]?.status ?? 'new'), active)")
    expect(handlers).toContain('SELECT item_status, source_type, sell_price, qty')
  })
})

const stock = { item_status: 'pending', source_type: 'warehouse' }
const toOrder = { item_status: 'pending', source_type: 'supplier' }
const ordered = { item_status: 'ordered', source_type: 'supplier' }
const arrived = { item_status: 'arrived', source_type: 'supplier' }
const canceled = { item_status: 'canceled', source_type: 'supplier' }

// 30.11.2026: складський товар із бронню показувався «ще не прибуло», а замовлення з усіма прибулими деталями лишалось «Нове».
describe('order item readiness', () => {
  it('a reserved stock item is ready like an arrived one; in a draft it is not (a draft holds no reserve)', () => {
    expect(itemReadyToHandOver(stock, 'new')).toBe(true)
    expect(itemReadyToHandOver(arrived, 'new')).toBe(true)
    expect(itemReadyToHandOver(stock, 'lead')).toBe(false)
    expect(itemReadyToHandOver(stock, 'quoted')).toBe(false)
    expect(itemReadyToHandOver(toOrder, 'new')).toBe(false)
    expect(itemReadyToHandOver(ordered, 'ordered')).toBe(false)
    // Складську позицію, яку вручну відмітили «замовлено», чекаємо як звичайну.
    expect(itemReadyToHandOver({ item_status: 'ordered', source_type: 'warehouse' }, 'ordered')).toBe(false)
  })

  it('order status follows its items', () => {
    // Усі деталі прибули, одна позиція зі складу — «до видачі», а не «Нове».
    expect(orderStatusFromItems('ordered', [stock, arrived, arrived])).toBe('ready')
    expect(orderStatusFromItems('new', [stock])).toBe('ready')
    // Одну з двох замовили — ще не «замовлено».
    expect(orderStatusFromItems('new', [ordered, toOrder])).toBe('new')
    expect(orderStatusFromItems('new', [ordered, ordered, stock])).toBe('ordered')
    // Частина прибула, решта їде — «замовлено».
    expect(orderStatusFromItems('ordered', [arrived, ordered])).toBe('ordered')
    expect(orderStatusFromItems('ordered', [arrived, toOrder])).toBe('new')
    expect(orderStatusFromItems('in_progress', [arrived, toOrder])).toBe('in_progress')
    // Скасовані позиції не рахуються.
    expect(orderStatusFromItems('ordered', [arrived, canceled])).toBe('ready')
    expect(orderStatusFromItems('ordered', [canceled])).toBe('new')
    expect(orderStatusFromItems('ordered', [{ item_status: 'handed' }, arrived])).toBe('ready')
  })

  it('«клієнту повідомили» is kept while everything is ready, and recalculated when it is not', () => {
    expect(orderStatusFromItems('called', [arrived, stock])).toBe('called')
    expect(orderStatusFromItems('no_answer', [arrived])).toBe('no_answer')
    expect(orderStatusFromItems('called', [arrived, toOrder])).toBe('new')
    expect(orderStatusFromItems('called', [arrived, ordered])).toBe('ordered')
  })

  it('drafts and closed orders are never touched', () => {
    for (const status of ['lead', 'quoted', 'completed', 'canceled', 'archived']) {
      expect(orderStatusFromItems(status, [arrived])).toBe(status)
      expect(orderStatusAfterSave(status, [arrived])).toBe(status)
    }
  })

  it('saving the form changes only readiness and keeps a manual status', () => {
    // Оформили замовлення з одних складських товарів — одразу «до видачі».
    expect(orderStatusAfterSave('new', [stock, stock])).toBe('ready')
    // Додали деталь під замовлення до готового — знову «нове».
    expect(orderStatusAfterSave('ready', [stock, toOrder], [stock])).toBe('new')
    expect(orderStatusAfterSave('called', [stock, ordered], [stock])).toBe('ordered')
    // Сторінка блокнота «подзвонили» з неготовими позиціями: правка бланка стан не міняє.
    expect(orderStatusAfterSave('called', [toOrder, toOrder], [toOrder])).toBe('called')
    expect(orderStatusAfterSave('arrived', [toOrder])).toBe('arrived')
    // Ручне «замовлено» (у т.ч. перенесене з блокнота) бланк не затирає.
    expect(orderStatusAfterSave('ordered', [toOrder])).toBe('ordered')
    expect(orderStatusAfterSave('in_progress', [ordered])).toBe('in_progress')
    expect(orderStatusAfterSave('new', [toOrder])).toBe('new')
  })
})
