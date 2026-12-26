import { DEFAULT_TENANT_ID } from '../../db/localTypes'
import type { LocalDatabase } from '../../db/localDatabase'
import { cashAmount, cashSum, readOpenCashBalance } from '../cashBalance'
import { businessDateKey } from './posShared'

/**
 * «Каса та витрати» і минулі зміни (26.12.2026, огляд «Чеків та касових операцій», пакет 258).
 *
 * Було: у списку й підсумках лише ручні внесення та видачі, а зарплата й оплата постачальнику з каси — ні, хоча при
 * закритті зміни вони враховані; «Баланс» показував внесення мінус видачі, а не готівку в касі. Тепер список, підсумки
 * й залишок рахуються за тими самими видами руху, що й закриття зміни (cashBalance.ts). Продажі й повернення сюди
 * не входять — вони в сусідніх вкладках.
 */
export const HANDOVER_NOTE = 'Здано власнику при закритті зміни'

const JOURNAL_TYPES = "('cash_in', 'cash_out', 'salary_payout', 'supplier_payment')"

export interface CashJournalRow {
  id: string
  shift_id: string
  type: 'in' | 'out'
  /** Вид руху: ручне внесення/видача, зарплата чи оплата постачальнику. */
  kind: 'cash_in' | 'cash_out' | 'salary_payout' | 'supplier_payment'
  source: string
  amount: number
  note: string | null
  created_by: string
  cashier_name: string | null
  created_at: string
}

export interface CashJournal {
  /** 'shift' — лише власна відкрита зміна; 'day' — операції всіх касирів за сьогодні (власник, адміністратор). */
  scope: 'shift' | 'day'
  shift_id: string | null
  rows: CashJournalRow[]
  total_in: number
  total_out: number
  /** Готівка у відкритих змінах: у касира — власна, у власника — кожного касира. */
  drawers: Array<{ shift_id: string; cashier_id: string; cashier_name: string | null; amount: number }>
}

function toRow(row: any): CashJournalRow {
  return {
    id: row.id, shift_id: row.shift_id, type: row.type === 'cash_in' ? 'in' : 'out', kind: row.type,
    source: row.source ?? 'cashbox', amount: Number(row.amount), note: row.notes ?? null,
    created_by: row.user_id ?? 'local', cashier_name: row.cashier_name ?? null, created_at: row.created_at,
  }
}

const SELECT_ROWS = `
  SELECT c.id, c.shift_id, c.user_id, c.type, c.source, c.amount, c.notes, c.created_at, u.full_name AS cashier_name
  FROM cash_operations c
  LEFT JOIN shifts s ON s.id = c.shift_id AND s.tenant_id = c.tenant_id
  LEFT JOIN staff_users u ON u.id = COALESCE(s.cashier_id, c.user_id) AND u.tenant_id = c.tenant_id
  WHERE c.tenant_id = ? AND c.deleted_at IS NULL AND c.type IN ${JOURNAL_TYPES}`

export function shiftCashRows(db: LocalDatabase, shiftId: string, tenantId = DEFAULT_TENANT_ID): CashJournalRow[] {
  return (db.prepare(`${SELECT_ROWS} AND c.shift_id = ? ORDER BY julianday(c.created_at) DESC, c.id`).all(tenantId, shiftId) as any[]).map(toRow)
}

export function cashTotals(rows: readonly CashJournalRow[]): { total_in: number; total_out: number } {
  const sum = (type: 'in' | 'out') => cashSum(0, ...rows.filter(row => row.type === type).map(row => cashAmount(row.amount)))
  return { total_in: sum('in'), total_out: sum('out') }
}

/** Операції всіх касирів за київську добу. Межі доби — за бізнес-датою, а не за UTC. */
function dayCashRows(db: LocalDatabase, tenantId: string, now: Date): CashJournalRow[] {
  const from = new Date(now.getTime() - 26 * 3_600_000).toISOString()
  const today = businessDateKey(now.toISOString())
  return (db.prepare(`${SELECT_ROWS} AND julianday(c.created_at) >= julianday(?) ORDER BY julianday(c.created_at) DESC, c.id`).all(tenantId, from) as any[])
    .filter(row => businessDateKey(row.created_at) === today).map(toRow)
}

export function readCashJournal(db: LocalDatabase, actor: { id: string; role: string; tenant_id: string }, now = new Date()): CashJournal {
  const all = actor.role === 'owner' || actor.role === 'admin'
  return db.readSnapshot(() => {
    const shifts = db.prepare(`
      SELECT s.id, s.cashier_id, u.full_name AS cashier_name
      FROM shifts s LEFT JOIN staff_users u ON u.id = s.cashier_id AND u.tenant_id = s.tenant_id
      WHERE s.tenant_id = ? AND s.status = 'open' AND s.deleted_at IS NULL ${all ? '' : 'AND s.cashier_id = ?'}
      ORDER BY s.opened_at DESC
    `).all(...(all ? [actor.tenant_id] : [actor.tenant_id, actor.id])) as Array<{ id: string; cashier_id: string; cashier_name: string | null }>
    const own = shifts.find(shift => shift.cashier_id === actor.id) ?? null
    const rows = all ? dayCashRows(db, actor.tenant_id, now) : own ? shiftCashRows(db, own.id, actor.tenant_id) : []
    return {
      scope: all ? 'day' as const : 'shift' as const, shift_id: own?.id ?? null, rows, ...cashTotals(rows),
      drawers: (all ? shifts : own ? [own] : []).map(shift => ({
        shift_id: shift.id, cashier_id: shift.cashier_id, cashier_name: shift.cashier_name, amount: readOpenCashBalance(db, actor.tenant_id, shift.id),
      })),
    }
  })
}

export interface ClosedShiftRow {
  id: string
  cashier_id: string
  cashier_name: string | null
  opened_at: string
  closed_at: string | null
  /** Здано власнику при закритті. */
  handed_over: number
  /** Лишилось у касі: розмін або вся готівка, якщо нічого не здавали. */
  left_in_drawer: number | null
  /** Нестача (мінус) чи надлишок (плюс). */
  variance: number | null
  notes: string | null
}

/** Минулі зміни — хто, коли закрив, скільки здав і яка була різниця. Лише читання. */
export function listClosedShifts(db: LocalDatabase, tenantId = DEFAULT_TENANT_ID, limit = 20): ClosedShiftRow[] {
  const count = Math.max(1, Math.min(200, Math.trunc(Number(limit)) || 20))
  return (db.prepare(`
    SELECT s.id, s.cashier_id, u.full_name AS cashier_name, s.opened_at, s.closed_at, s.closing_cash, s.cash_variance, s.notes,
      COALESCE((SELECT SUM(c.amount) FROM cash_operations c WHERE c.shift_id = s.id AND c.tenant_id = s.tenant_id
        AND c.deleted_at IS NULL AND c.type = 'cash_out' AND c.notes = ?), 0) AS handed_over
    FROM shifts s LEFT JOIN staff_users u ON u.id = s.cashier_id AND u.tenant_id = s.tenant_id
    WHERE s.tenant_id = ? AND s.status = 'closed' AND s.deleted_at IS NULL
    ORDER BY julianday(COALESCE(s.closed_at, s.opened_at)) DESC, s.id DESC LIMIT ?
  `).all(HANDOVER_NOTE, tenantId, count) as any[]).map(row => ({
    id: row.id, cashier_id: row.cashier_id, cashier_name: row.cashier_name ?? null, opened_at: row.opened_at, closed_at: row.closed_at ?? null,
    handed_over: Number(row.handed_over), left_in_drawer: row.closing_cash == null ? null : Number(row.closing_cash),
    variance: row.cash_variance == null ? null : Number(row.cash_variance), notes: row.notes ?? null,
  }))
}
