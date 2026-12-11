import { beforeEach, describe, expect, it, vi } from 'vitest'

const printHtml = vi.fn()
vi.mock('@/lib/printService', () => ({ PrintService: {
  printHtml: (...args: unknown[]) => printHtml(...args),
  escapeHtml: (value: unknown) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
} }))

import { pickingListLines, printPickingList } from './PickingListPrint'

// 11.12.2026 (перевірка вкладки замовлень): збірочний лист друкував скасовані позиції, а в заголовку стояв початок
// внутрішнього коду замовлення замість його номера.
const line = (name: string, status: string, extra: Record<string, unknown> = {}) => ({
  id: name, order_id: 'o1', name, sku: 'S-' + name, product_id: 'p-' + name, supplier_id: null, source_type: 'warehouse',
  item_status: status, buy_price: 100, sell_price: 200, qty: 1, expected_date: null, storage_bin: 'A-1', ...extra,
})
const order = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  id: 'a1b2c3d4-0000-4000-8000-000000000000', order_number: 260, kp_number: null, created_at: '2026-12-10T10:00:00.000Z',
  customer: { full_name: 'Петренко Олег', phone: '0671234567' }, comment: null, items, ...extra,
}) as never

beforeEach(() => printHtml.mockReset())

describe('the picking list prints what has to be picked, under the order number', () => {
  it('canceled and returned lines and the draft note are left out; the rest keep their order', () => {
    const lines = pickingListLines([
      line('Фільтр s', 'pending'), line('Скасовані колодки s', 'canceled'), line('Повернений диск s', 'returned'),
      line('Нотатка s', 'pending', { is_draft_note: true }), line('Свічка s', 'arrived'),
    ] as never)
    expect(lines.map(item => item.name)).toEqual(['Фільтр s', 'Свічка s'])
  })

  it('the printed sheet has no canceled line and shows the order number, not a piece of the internal code', () => {
    printPickingList(order([line('Фільтр s', 'pending'), line('Скасовані колодки s', 'canceled')]))
    const html = String(printHtml.mock.calls[0][0])
    expect(html).toContain('Фільтр s')
    expect(html).not.toContain('Скасовані колодки s')
    expect(html).toContain('<strong>Замовлення:</strong> #260')
    expect(html).toContain('Збірочний лист замовлення #260')
    expect(html).not.toContain('a1b2c3d4')
  })

  it('an order without a number keeps the short code, so the sheet is never nameless', () => {
    printPickingList(order([line('Фільтр s', 'pending')], { order_number: null }))
    expect(String(printHtml.mock.calls[0][0])).toContain('<strong>Замовлення:</strong> #a1b2c3d4')
  })
})
