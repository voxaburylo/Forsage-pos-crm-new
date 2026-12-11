import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OrderInlineView } from './OrderInlineView'
import { ITEM_STATUS_CONFIG, SOURCE_CONFIG, STATUS_CONFIG, type CustomerOrder } from './ordersPageModel'

// 10.12.2026: вбудований перегляд замовлення винесено з OrdersPage.tsx (правило великих файлів) без змін, крім рядка
// наступних авто: після часткової видачі «по авто» він більше не показує авто без позицій.
const noop = () => undefined
const base = {
  id: 'o1', order_number: 12, kp_number: null, status: 'lead', source: 'phone', customer_id: 'c1', chat_id: null,
  customer: { id: 'c1', full_name: 'Петренко Олег', phone: '0671234567' },
  vehicle_info: { make: 'Renault', model: 'Megane', vin: 'VF1', cars: [{ key: 'car-2', car: 'VW Golf 2008', vin: 'WVW', item_ids: ['i2'] }] },
  comment: null, total_amount: 46000, total_paid: 0, prepayment: 0, discount_amount: 0, pickup_deadline_at: null,
  created_at: '2026-12-10T08:00:00Z', updated_at: '2026-12-10T08:00:00Z',
  items: [
    { id: 'i1', name: 'Фільтр', sku: 'W75', qty: 1, sell_price: 36500, buy_price: 20000, source_type: 'supplier', item_type: 'product', item_status: 'pending' },
    { id: 'i2', name: 'Свічка', sku: 'BKR6E', qty: 1, sell_price: 9500, buy_price: 5000, source_type: 'supplier', item_type: 'product', item_status: 'pending' },
  ],
} as unknown as CustomerOrder
const render = (order: CustomerOrder) => renderToStaticMarkup(
  <OrderInlineView order={order} now={new Date('2026-12-10T09:00:00Z')} onOpenFull={noop} onEditDraft={noop} onOpenChat={noop}
    onChangeStatus={noop} onItemStatus={noop} onPay={noop} onHandedOver={noop} onCancel={noop} onRepeat={noop} />)

describe('the order inline view (moved out of OrdersPage)', () => {
  it('shows the customer, the lines and every car that still has lines', () => {
    const html = render(base)
    expect(html).toContain('Петренко Олег')
    expect(html).toContain('Фільтр')
    expect(html).toContain('+ Авто 2: VW Golf 2008')
  })

  it('a car without lines (after a hand-over by car) is not shown', () => {
    const rest = { ...base, items: base.items.filter(item => item.id === 'i1') } as CustomerOrder
    const html = render(rest)
    expect(html).toContain('Фільтр')
    expect(html).not.toContain('Авто 2')
  })

  it('OrdersPage keeps using the same tables and the moved view', () => {
    expect(STATUS_CONFIG.lead.label).toBe('Чернетка')
    expect(SOURCE_CONFIG.phone.label).toBeTruthy()
    expect(ITEM_STATUS_CONFIG.handed).toBeTruthy()
    const page = readFileSync(new URL('./OrdersPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("import { OrderInlineView } from './OrderInlineView'")
    expect(page).not.toContain('function OrderInlineView(')
    // 11.12.2026: картка телефона — у OrderPhoneCard.tsx.
    expect(readFileSync(new URL('./OrderPhoneCard.tsx', import.meta.url), 'utf8')).toContain('<OrderCardCars info={o.vehicle_info} items={o.items} />')
  })
})
