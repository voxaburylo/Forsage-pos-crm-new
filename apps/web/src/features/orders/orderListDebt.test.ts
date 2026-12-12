import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { orderHasDebt } from './orderListDebt'

// 06.12.2026, огляд зручності: чернетки у списку замовлень показували червоне «Борг».
describe('debt in the orders list', () => {
  it('a draft owes nothing', () => {
    expect(orderHasDebt({ status: 'lead', total_amount: 59000 }, 0)).toBe(false)
    expect(orderHasDebt({ status: 'quoted', total_amount: 59000 }, 0)).toBe(false)
    expect(orderHasDebt({ status: 'canceled', total_amount: 59000 }, 0)).toBe(false)
  })

  it('a placed order still shows its debt', () => {
    expect(orderHasDebt({ status: 'new', total_amount: 59000 }, 10000)).toBe(true)
    expect(orderHasDebt({ status: 'completed', total_amount: 59000 }, 59000)).toBe(false)
  })

  // 11.12.2026, скарга власника «багато дрібних деталей»: «Борг 380 ₴» поруч із «380 ₴», коли ще нічого не сплачено.
  it('nothing paid and nothing handed over — no red «Борг», it only repeated the sum', () => {
    expect(orderHasDebt({ status: 'new', total_amount: 38000, items: [{ item_status: 'pending' }, { item_status: 'arrived' }] }, 0)).toBe(false)
    expect(orderHasDebt({ status: 'in_progress', total_amount: 38000 })).toBe(false)
  })

  it('goods handed over (even part of them) or a part paid — the debt is shown', () => {
    expect(orderHasDebt({ status: 'new', total_amount: 38000, items: [{ item_status: 'handed' }, { item_status: 'pending' }] }, 0)).toBe(true)
    expect(orderHasDebt({ status: 'completed', total_amount: 38000 }, 0)).toBe(true)
    expect(orderHasDebt({ status: 'new', total_amount: 38000, total_paid: 10000 })).toBe(true)
  })

  it('both the table and the phone cards use it', () => {
    const page = readFileSync(new URL('./OrdersPage.tsx', import.meta.url), 'utf8')
    // 06.12.2026: список на ПК винесено в OrdersDesktopList.tsx — картки телефона лишились у OrdersPage.tsx.
    const desktop = readFileSync(new URL('./OrdersDesktopList.tsx', import.meta.url), 'utf8')
    // 11.12.2026: картка телефона — у OrderPhoneCard.tsx.
    expect(readFileSync(new URL('./OrderPhoneCard.tsx', import.meta.url), 'utf8').split('orderHasDebt(o, paid)').length - 1).toBe(1)
    expect(desktop.split('orderHasDebt(order, paid)').length - 1).toBe(1)
    expect(page).not.toContain("o.status !== 'canceled' && o.total_amount > paid")
  })
})
