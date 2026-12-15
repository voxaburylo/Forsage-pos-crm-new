import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CustomerVehicle } from '@/types/customer'
import type { CustomerOrder } from './orderApi'
import type { OrderLine } from './OrderLineRow'
import { canReplaceLine, orderEditSurplus, savedVehicleByVin } from './orderEditChecks'
import { cancellationText, managerSettlementAction, paymentHint } from './orderSettlementText'
import { orderBalanceLabel } from './orderListDebt'
import { CustomerActiveOrders, activePreview } from '../customers/CustomerActiveOrders'
import { OrderStepChips } from './OrderStepChips'

describe('editing and settling an order', () => {
  it('reuses exactly one known VIN', () => {
    const car = { id: 'a', vin: 'WVWZZZ1KZAW000001' } as CustomerVehicle
    expect(savedVehicleByVin([car], ' wvWzzz1KZAW000001 ')).toEqual(car)
    expect(savedVehicleByVin([car, car], car.vin!)).toBeNull()
    expect(savedVehicleByVin([car], 'wvwzzz1')).toBeNull()
  })
  it('ignores a late part lookup on a different or already issued line', () => {
    const line = { local_key: 'l', product_id: 'p', sku: 'B', name: 'Стартер' } as OrderLine
    expect(canReplaceLine({ ...line, qty: '2' }, line)).toBe(true)
    expect(canReplaceLine({ ...line, local_key: 'other' }, line)).toBe(false)
    expect(canReplaceLine({ ...line, item_status: 'handed' }, line)).toBe(false)
    expect(canReplaceLine({ ...line, sku: 'A' }, line)).toBe(false)
  })
  it('keeps the paid customer on a phone while still allowing a car change', () => {
    const html = renderToStaticMarkup(<OrderStepChips step={3} hasCustomer customerLocked onStep={() => {}} />)
    expect(html).not.toContain('Повернутися: Клієнт')
    expect(html).toContain('Повернутися: Автомобіль')
    expect(orderEditSurplus(5000, 50, 4999)).toBe(49)
    expect(orderEditSurplus(5000, 50, 4900)).toBe(0)
  })
  it('distinguishes settlement, deposit and handover-only permissions', () => {
    expect(managerSettlementAction('sale', false, true)).toBe('Оплата й видача')
    expect(managerSettlementAction('sale', false, false)).toBe('Оплата')
    expect(managerSettlementAction('sale', true, false)).toBeNull()
    expect(managerSettlementAction('sale', true, true)).toBe('Видача · оплачено')
    expect(managerSettlementAction('deposit', false, true)).toBe('Оплата')
    expect(managerSettlementAction('deposit', true, true)).toBeNull()
    expect(managerSettlementAction('handover', false, true)).toBeNull()
    expect(managerSettlementAction(null, false, true)).toBeNull()
    expect(paymentHint('manager')).toContain('право')
    expect(paymentHint('cashier')).toContain('на касі')
  })
  it('shows an advance even on a legacy order with zero total_paid and accounts for a shared discount', () => {
    const active = { id: 'o', status: 'new', total_amount: 10000, total_paid: 0, prepayment: 3000,
      discount_amount: 1500, order_number: 2, items: [] } as unknown as CustomerOrder
    const orders = [{ ...active, status: 'completed' as const }, active]
    expect(activePreview(orders)).toHaveLength(1)
    const html = renderToStaticMarkup(<CustomerActiveOrders orders={orders} open={()=>{}} />)
    expect(html).toContain('Внесено 30,00')
    expect(html).toContain('До сплати 55,00')
    expect(cancellationText(active)).toContain('Внесено 30,00')
    expect(orderBalanceLabel('completed')).toBe('Видано в борг')
    expect(orderBalanceLabel('new')).toBe('До сплати')
  })
})
