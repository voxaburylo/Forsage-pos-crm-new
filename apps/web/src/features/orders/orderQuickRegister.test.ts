import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { quickRegisterOrder, quickRegisterRefusal } from './orderQuickRegister'

// 11.12.2026 (перевірка вкладки замовлень): кнопка «Оформити» на чернетці у списку обходила правило бланка
// «без закупки в позиції під замовлення не оформлюємо» (пакет 170).
const line = { id: 'i1', order_id: 'o1', name: 'Колодки s TRW', sku: 'GDB1330', qty: 1, sell_price: 98500, buy_price: 0,
  source_type: 'supplier' as const, item_type: 'product' as const, item_status: 'pending' as const }
const draft = (items: unknown[]) => ({ id: 'o1', order_number: 248, kp_number: null, items }) as never

describe('the «Оформити» button on a draft in the order list follows the rule of the order form', () => {
  it('a supplier line without a purchase price stops the registration and names the line', () => {
    const refusal = quickRegisterRefusal(draft([{ ...line, name: 'Фільтр s', buy_price: 25000 }, line]), true)
    expect(refusal).toContain('#248 не оформлено')
    expect(refusal).toContain('Рядок 2 «Колодки s TRW»')
    expect(refusal).toContain('не вказано закупку')
  })

  it('lines the form does not check do not stop it either', () => {
    expect(quickRegisterRefusal(draft([{ ...line, buy_price: 70000 }]), true)).toBeNull()
    expect(quickRegisterRefusal(draft([{ ...line, source_type: 'warehouse' }]), true)).toBeNull()
    expect(quickRegisterRefusal(draft([{ ...line, item_type: 'service' }]), true)).toBeNull()
    expect(quickRegisterRefusal(draft([{ ...line, item_status: 'canceled' }]), true)).toBeNull()
    expect(quickRegisterRefusal(draft([{ ...line, is_draft_note: true }]), true)).toBeNull()
    expect(quickRegisterRefusal(draft([]), true)).toBeNull()
  })

  it('a worker who cannot see purchase prices is not stopped, as in the form', () => {
    expect(quickRegisterRefusal(draft([line]), false)).toBeNull()
  })

  it('registers only when nothing is missing', async () => {
    const register = vi.fn(async () => undefined)
    expect(await quickRegisterOrder(draft([line]), true, register)).toContain('не оформлено')
    expect(register).not.toHaveBeenCalled()
    expect(await quickRegisterOrder(draft([{ ...line, buy_price: 70000 }]), true, register)).toBeNull()
    expect(register).toHaveBeenCalledWith('o1')
  })

  it('the list uses this check and no longer changes the status directly', () => {
    const page = readFileSync(new URL('./OrdersPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("quickRegisterOrder(order, canSeePurchase, id => orderApi.updateStatus(id, 'new'")
    expect(page).not.toContain("await orderApi.updateStatus(order.id, 'new'")
  })
})
