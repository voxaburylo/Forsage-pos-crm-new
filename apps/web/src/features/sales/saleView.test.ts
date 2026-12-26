import { describe, expect, it } from 'vitest'
import type { Sale, SaleItem } from '@/types/sale'
import { cashPurpose } from '@/features/cashflow/cashPurpose'
import { isRealSale, paymentPartsText, saleGoods, saleStatus } from './saleView'
import { receiptSellerName } from './salePeople'
import { emptySaleHistoryView, saleHistoryRequest } from './saleHistoryView'

const item = (name: string, qty = 1, sku = 'X') => ({ id: name, qty, sku, description: null, product: { id: name, sku, name, unit: 'шт' } }) as unknown as SaleItem

describe('receipt journal and window (26.12.2026)', () => {
  it('names every state in words and marks a partial return', () => {
    expect(saleStatus({ status: 'completed' })).toEqual({ label: 'Виконано', color: 'green' })
    expect(saleStatus({ status: 'completed', returned_total: 500 }).label).toBe('Повернено частково')
    expect(saleStatus({ status: 'completed', returns: [{}] as Sale['returns'] }).label).toBe('Повернено частково')
    expect(saleStatus({ status: 'returned', returned_total: 500 }).label).toBe('Повернено')
    for (const status of ['cancelled', 'suspended', 'voided', 'draft', 'ready_for_pickup'] as const) {
      expect(saleStatus({ status }).label).not.toMatch(/[a-z]/i)
      expect(isRealSale({ status })).toBe(false)
    }
  })
  it('splits a mixed payment and stays silent about a single one', () => {
    const amounts = { cash_amount: 60000, card_amount: 0, transfer_amount: 40000, debt_amount: 0 }
    expect(paymentPartsText(amounts).replace(/\s/g, ' ')).toMatch(/^Готівка 600,00 ₴ \+ Переказ 400,00 ₴$/)
    expect(paymentPartsText({ ...amounts, transfer_amount: 0 })).toBe('')
    expect(paymentPartsText({ cash_amount: 0, card_amount: 0 })).toBe('')
  })
  it('shows the wanted goods first, in either language, and counts the rest', () => {
    const items = [item('Олива 5W40'), item('Свічка запалювання', 4), item('Фільтр масляний WIX', 1, 'WL7129')]
    expect(saleGoods(items)).toEqual({ first: 'Олива 5W40', more: 2 })
    expect(saleGoods(items, 'фильтр масляный')).toEqual({ first: 'Фільтр масляний WIX', more: 2 })
    expect(saleGoods(items, 'свечи')).toEqual({ first: 'Свічка запалювання × 4', more: 2 })
    expect(saleGoods(items, 'wl7129')?.first).toBe('Фільтр масляний WIX')
    expect(saleGoods([])).toBeNull()
  })
  it('prints the seller like the till: the manager, then the cashier, and never a service phrase', () => {
    const manager = { id: 'm', full_name: 'Менеджер', is_active: false }, cashier = { id: 'c', full_name: 'Касир' }
    expect(receiptSellerName({ manager, cashier })).toBe('Менеджер')
    expect(receiptSellerName({ manager: null, cashier })).toBe('Касир')
    expect(receiptSellerName({ manager: { id: 'm', full_name: '' }, cashier: null })).toBe('')
  })
  it('takes the unit price the way the screen shows it', () => {
    for (const unitPrice of ['1170', '1 170', '1\u00a0170,00 ₴', '1170 грн', '1 170.00']) {
      expect(saleHistoryRequest({ ...emptySaleHistoryView(), unitPrice }), unitPrice).toMatchObject({ error: '', params: { unit_price: 117000 } })
    }
    for (const unitPrice of ['-5', '1,234', 'сто']) expect(saleHistoryRequest({ ...emptySaleHistoryView(), unitPrice }).error, unitPrice).not.toBe('')
  })
  it('says where the cash came from or went', () => {
    expect(cashPurpose({ type: 'in', kind: 'cash_in', source: 'change_fund' })).toBe('Розмін у касу')
    expect(cashPurpose({ type: 'out', kind: 'cash_out', source: 'cashbox' })).toBe('Виручка з каси')
    expect(cashPurpose({ type: 'out', kind: 'salary_payout', source: 'cashbox' })).toBe('Зарплата')
    expect(cashPurpose({ type: 'out', kind: 'salary_payout', source: 'owner_funds' })).toBe('Зарплата коштами власника')
    expect(cashPurpose({ type: 'out', kind: 'supplier_payment', source: 'cashbox' })).toBe('Оплата постачальнику')
    expect(cashPurpose({ type: 'out' })).toBe('—')
  })
})
