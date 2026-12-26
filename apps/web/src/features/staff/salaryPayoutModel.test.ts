import { describe, expect, it } from 'vitest'
import { payoutDetails, payoutErrorText, payoutQuestion, payoutRows, payoutTotal } from './salaryPayoutModel'

// 23.11.2026 (власник): касир видає зарплату наприкінці дня; бракує готівки — «коштами власника».
describe('salary payout for the cashier', () => {
  it('keeps only real rows and never shows a negative amount due', () => {
    const rows = payoutRows([
      { employee_id: 'a', employee_name: 'A', role: 'cashier', earned: 100, paid: 0, penalty: 0, pending_day_rate: 0, due: 100 },
      { employee_id: 'b', employee_name: 'B', role: 'manager', earned: 0, paid: 50, penalty: 0, pending_day_rate: 0, due: -50 },
      null, 'x', { employee_name: 'no id' },
    ])
    expect(rows.map(row => [row.employee_id, row.due])).toEqual([['a', 100], ['b', 0]])
    expect(payoutTotal(rows)).toBe(100)
    expect(payoutRows(undefined)).toEqual([])
  })

  it('when the till has too little cash, says what to do', () => {
    expect(payoutErrorText('У касі недостатньо готівки для цієї виплати')).toContain('Коштами власника')
    expect(payoutErrorText('Касова зміна не відкрита')).toBe('Касова зміна не відкрита')
  })

  // 26.12.2026: до видачі — увесь невиданий заробіток, тож рядок має пояснювати, звідки сума.
  it('explains the sum: today, earlier days, taken in advance, paid', () => {
    const row = { employee_id: 'a', employee_name: 'A', role: 'cashier', earned: 80000, paid: 0, penalty: 0, pending_day_rate: 0, due: 160000, carried: 80000 }
    const text = (value: string) => value.replace(/\s/g, ' ')
    expect(text(payoutDetails(row))).toBe('Сьогодні зароблено 800,00 ₴ · за попередні дні 800,00 ₴')
    expect(text(payoutDetails({ ...row, carried: -5000, penalty: 1000, paid: 2000 }))).toBe('Сьогодні зароблено 800,00 ₴ · узято наперед 50,00 ₴ · штраф 10,00 ₴ · видано 20,00 ₴')
    expect(text(payoutDetails({ ...row, carried: undefined }))).toBe('Сьогодні зароблено 800,00 ₴')
  })

  it('names the person and the sum; owner funds means the whole sum, not the missing part', () => {
    expect(payoutQuestion({ employee_name: 'Анна', due: 80000 }, 'cashbox').replace(/\s/g, ' ')).toBe('Видати Анна 800,00 ₴ з каси?')
    expect(payoutQuestion({ employee_name: 'Анна', due: 80000 }, 'owner_funds')).toContain('Якщо він доніс лише частину')
  })
})
