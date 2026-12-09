import { describe, expect, it } from 'vitest'
import { orderViberText, formOrderViberText } from './orderViberText'
import { combinedOrderQty } from './orderUx'
import { orderLineAmounts, orderDiscount, orderDue, orderPaidAmount, orderPayable } from './orderMoney'
import { orderHasDebt } from './orderListDebt'
import { orderDebt } from './orderViewModel'
import { orderFormHtml } from './orderDocuments'

// 07.12.2026, перевірка власника: «подивись, де неправильно рахує».
describe('one «to pay» rule for every order screen', () => {
  it('uses the same cents for a returnable part in the form, print and customer text', () => {
    const item = { name: 'Стартер', qty: 2, sell_price: 15000, core_deposit_amount: 5000 }
    const order = { id: 'test', created_at: '2026-12-09', items: [item], total_amount: 40000, discount_amount: 2000, total_paid: 38000 } as never
    const text = orderViberText(order)
    expect(text).toContain('Застава — 100 грн')
    expect(text).toContain('Знижка — 20 грн')
    expect(text).toContain('Сума: 380 грн\nОплачено')
    expect(formOrderViberText({ items: [{ ...item, qty: '2', sell_price: '150' }], discountKop: 2000, fullyPaid: true, selectedVehicle: null, loadedVehicleInfo: null })).toBe(text)
    const html = orderFormHtml(order, {} as never)
    expect(html).toContain('застава 100')
    expect(html).toContain('400')
    expect(combinedOrderQty('0,1', '0.2')).toBe('0.3')
    expect(orderLineAmounts(101, 0.5, 101)).toEqual({ goods: 51, deposit: 51, total: 102 })
  })

  const paidWithDiscount = { status: 'ordered', total_amount: 1615850, discount_amount: 50000, total_paid: 1565850, prepayment: 0 }

  it('a fully paid order with a discount owes nothing (was «Борг 500 грн»)', () => {
    expect(orderPayable(paidWithDiscount)).toBe(1565850)
    expect(orderDue(paidWithDiscount)).toBe(0)
    expect(orderHasDebt(paidWithDiscount, 1565850)).toBe(false)
    expect(orderDebt(paidWithDiscount as never)).toBe(0)
  })

  it('paid is the larger of «внесено» and «передоплата», like the till', () => {
    expect(orderPaidAmount({ total_amount: 1000, total_paid: 0, prepayment: 300 })).toBe(300)
    expect(orderDue({ status: 'new', total_amount: 1000, discount_amount: 100, total_paid: 0, prepayment: 300 })).toBe(600)
  })

  it('cancelled owes nothing; a discount never makes the sum negative', () => {
    expect(orderDue({ status: 'canceled', total_amount: 1000, total_paid: 0 })).toBe(0)
    expect(orderDiscount({ total_amount: 100, discount_amount: 500 })).toBe(100)
    expect(orderPayable({ total_amount: 100, discount_amount: 500 })).toBe(0)
  })

  it('the printed order form leaves cancelled and returned lines out of «До сплати» and shows the discount', () => {
    const item = (id: string, sell: number, qty: number, status: string) => ({ id, name: 'Позиція ' + id, sku: null, qty, sell_price: sell, item_status: status, item_type: 'product', source_type: 'supplier' })
    const order = { id: 'o', order_number: 7, created_at: '2026-12-01T08:00:00Z', status: 'ordered', total_amount: 300000, discount_amount: 10000, total_paid: 50000, prepayment: 0, customer: null, vehicle_info: null,
      items: [item('a', 100000, 2, 'ordered'), item('b', 40000, 1, 'canceled'), item('c', 100000, 1, 'returned')] }
    const html = orderFormHtml(order as never, { name: 'Форсаж' } as never).replace(/\s/g, ' ')
    expect(html).toMatch(/Разом<\/td><td class="r">2 000,00 грн/) // лише «a»
    expect(html).toMatch(/Знижка<\/td><td class="r">−100,00 грн/)
    expect(html).toMatch(/До сплати<\/td><td class="r">1 400,00 грн/) // 2000 − 100 − 500
  })
})
