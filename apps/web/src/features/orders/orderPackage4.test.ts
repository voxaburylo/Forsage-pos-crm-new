import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { customerName } from './customerLabel'
import { orderLinePriceProblem } from './OrderLinePriceWarning'

// 29.11.2026 — план замовлень, пакети 2 і 4 (те, що не потребує рішень власника).
describe('orders: list, card and form hints', () => {
  it('a customer whose «name» is just the phone is shown as «Без імені» — the phone once, separately', () => {
    expect(customerName({ full_name: '+380 50 111 22 33' })).toBe('Без імені')
    expect(customerName({ full_name: null })).toBe('Без імені')
    expect(customerName({ full_name: 'Іван 0501112233' })).toBe('Іван 0501112233')
    expect(customerName({ full_name: 'Petro' })).toBe('Petro')
  })

  it('an order line warns about a missing purchase price and refuses-to-be sale below purchase', () => {
    expect(orderLinePriceProblem({ name: 'Колодки', itemType: 'product', buy: '0', sell: '1450' })?.tone).toBe('warn')
    expect(orderLinePriceProblem({ name: 'Колодки', itemType: 'product', buy: '900', sell: '850' })?.tone).toBe('error')
    expect(orderLinePriceProblem({ name: 'Колодки', itemType: 'product', buy: '900,5', sell: '1200' })).toBeNull()
    expect(orderLinePriceProblem({ name: 'Шиномонтаж', itemType: 'service', buy: '0', sell: '300' })).toBeNull()
    expect(orderLinePriceProblem({ name: '', itemType: 'product', buy: '0', sell: '0' })).toBeNull()
  })

  it('wiring: the card shows the line supplier and one main action, the rest in «⋯»', () => {
    const card = readFileSync(new URL('./OrderDetailPage.tsx', import.meta.url), 'utf8')
    expect(card).toContain('<OrderItemActions actions={actions ?? []}')
    expect(card).toContain('data-order-item-supplier')
    const actions = readFileSync(new URL('./OrderItemActions.tsx', import.meta.url), 'utf8')
    expect(actions).toContain("const main = actions.find(action => action.status !== 'canceled')")
    expect(readFileSync(new URL('./OrderFormPage.tsx', import.meta.url), 'utf8')).toContain('<OrderLinePriceWarning name={row.name}')
  })
})
