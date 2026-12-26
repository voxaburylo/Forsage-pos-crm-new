// 23.11.2026 (власник): касир наприкінці дня видає зарплату з каси, потім закриває зміну.
// Якщо готівки в касі бракує — власник доносить свої гроші, і касир видає «коштами власника».
import { formatMoney } from '@/lib/utils'

export interface PayoutRow {
  employee_id: string
  employee_name: string
  role: string
  earned: number
  paid: number
  penalty: number
  /** Невидане за попередні дні; від'ємне — працівник узяв наперед. Стара каса його не надсилає. */
  carried?: number
  pending_day_rate: number
  due: number
}

export const NOT_ENOUGH_CASH = 'У касі недостатньо готівки'

export function payoutRows(rows: unknown): PayoutRow[] {
  if (!Array.isArray(rows)) return []
  return rows
    .filter((row): row is PayoutRow => !!row && typeof row === 'object' && typeof (row as PayoutRow).employee_id === 'string')
    .map(row => ({ ...row, due: Math.max(0, Math.round(Number(row.due) || 0)) }))
}

export function payoutTotal(rows: PayoutRow[]): number {
  return rows.reduce((sum, row) => sum + row.due, 0)
}

/** З чого складається сума: щоб числа під іменем сходилися з тим, що видають. */
export function payoutDetails(row: PayoutRow): string {
  const carried = row.carried ?? 0
  return [
    `Сьогодні зароблено ${formatMoney(row.earned + row.pending_day_rate)}`,
    carried > 0 ? `за попередні дні ${formatMoney(carried)}` : carried < 0 ? `узято наперед ${formatMoney(-carried)}` : '',
    row.penalty > 0 ? `штраф ${formatMoney(row.penalty)}` : '',
    row.paid > 0 ? `видано ${formatMoney(row.paid)}` : '',
  ].filter(Boolean).join(' · ')
}

export function payoutQuestion(row: Pick<PayoutRow, 'employee_name' | 'due'>, fundSource: 'cashbox' | 'owner_funds'): string {
  if (fundSource === 'cashbox') return `Видати ${row.employee_name} ${formatMoney(row.due)} з каси?`
  // Записується вся сума як гроші власника: якщо він доніс лише різницю, у касі вийшла б нестача.
  return `Власник дав усю суму ${formatMoney(row.due)} для ${row.employee_name}? Залишок каси не зміниться.\n\n`
    + 'Якщо він доніс лише частину — натисніть «Скасувати», внесіть її в «Касі та витратах», а зарплату видайте «З каси».'
}

/** Пояснення до відмови: коли бракує готівки — підказати, що робити, а не лише «помилка». */
export function payoutErrorText(message: string): string {
  if (message.includes(NOT_ENOUGH_CASH)) return message + '. Якщо власник доніс свої гроші — внесіть їх у «Касі та витратах» або, якщо він дає всю суму, натисніть «Коштами власника».'
  return message
}
