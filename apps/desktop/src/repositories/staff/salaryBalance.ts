import type { LocalDatabase } from '../../db/localDatabase'

/**
 * Скільки видати працівнику (26.12.2026, рішення власника за оглядом «Видати зарплату»).
 *
 * Було: рахувався лише сьогоднішній день — невидана вчора ставка зникала, аванс, більший за денний заробіток, назавтра
 * забувався, а виплата боргу за минулий місяць забирала сьогоднішній заробіток. Тепер «до видачі» — увесь невиданий
 * заробіток мінус аванси та штрафи, з дня оновлення програми. Старий залишок (до цього дня) касиру не пропонується:
 * виплат до оновлення майже не записували, і він не є справжнім боргом.
 *
 * Шиномонтажників тут немає: їм видають за день робіт зі звіту шиномонтажу.
 */
export interface SalaryBalance {
  /** Увесь невиданий заробіток; від'ємний — працівник узяв наперед. */
  balance: number
  earned_today: number
  paid_today: number
  penalty_today: number
}

interface Row { employee_id: string; amount: number; type: string; period: string | null; day: string }

function fromKey(tenantId: string): string { return `salary-balance-from:v1:${tenantId}` }

/** День, з якого рахується залишок. Записується один раз — першою дією після оновлення програми. */
export function salaryCountFrom(db: LocalDatabase, tenantId: string, today: string): string {
  const key = fromKey(tenantId)
  const read = () => db.prepare('SELECT value_json FROM app_meta WHERE key = ?').get(key) as { value_json: string } | undefined
  const saved = read()
  if (saved) {
    const day: unknown = JSON.parse(saved.value_json)
    if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) return day
    throw new Error('Пошкоджений день початку розрахунку зарплати')
  }
  db.prepare('INSERT INTO app_meta(key, value_json, updated_at) VALUES (?, ?, ?)').run(key, JSON.stringify(today), new Date().toISOString())
  return today
}

export function salaryBalances(db: LocalDatabase, tenantId: string, from: string, workDate: string): Map<string, SalaryBalance> {
  // У межах дня — спершу зароблене, потім видане: ставка й виплата можуть бути записані в одну мить.
  const rows = db.prepare(`
    SELECT p.employee_id, p.amount, p.type, p.period, COALESCE(p.work_date, substr(p.created_at, 1, 10)) AS day
    FROM salary_payments p
    JOIN staff_users u ON u.id = p.employee_id AND u.tenant_id = p.tenant_id AND u.role NOT IN ('owner', 'tire_worker')
    WHERE p.tenant_id = ? AND p.deleted_at IS NULL
    ORDER BY day, p.type IN ('advance', 'penalty'), p.rowid
  `).all(tenantId) as unknown as Row[]
  const fromMonth = from.slice(0, 7)
  const result = new Map<string, SalaryBalance>()
  // Залишок до оновлення: окремо, лише щоб його виплата не зменшувала нового заробітку.
  const old = new Map<string, number>()
  for (const row of rows) {
    const id = String(row.employee_id)
    const amount = Math.round(Number(row.amount) || 0)
    const earning = row.type === 'salary' || row.type === 'bonus'
    const signed = earning ? amount : -amount
    if (row.day < from) { old.set(id, (old.get(id) ?? 0) + signed); continue }
    const value = result.get(id) ?? { balance: 0, earned_today: 0, paid_today: 0, penalty_today: 0 }
    result.set(id, value)
    const before = Math.max(0, old.get(id) ?? 0)
    // «Виплата / аванс» за місяць, що був до оновлення, закриває старий борг, а не сьогоднішній заробіток.
    if (row.type === 'advance' && row.period && row.period < fromMonth) { old.set(id, Math.max(0, before - amount)); continue }
    value.balance += signed
    if (row.day === workDate) {
      if (earning) value.earned_today += amount
      else if (row.type === 'advance') value.paid_today += amount
      else value.penalty_today += amount
    }
    // Видали більше, ніж зароблено після оновлення, а старий борг ще є — надлишок закриває його.
    if (row.type === 'advance' && value.balance < 0 && before > 0) {
      const covered = Math.min(before, -value.balance)
      old.set(id, before - covered)
      value.balance += covered
    }
  }
  return result
}

/** Ставку за цей день уже нараховано — програмою чи власником вручну («Нарахувати ставку»). */
export function hasDayRate(db: LocalDatabase, tenantId: string, employeeId: string, workDate: string): boolean {
  return Boolean(db.prepare(`
    SELECT id FROM salary_payments
    WHERE tenant_id = ? AND employee_id = ? AND work_date = ? AND deleted_at IS NULL
      AND (source = 'daily_rate' OR (source = 'manual' AND type = 'salary' AND COALESCE(period, substr(work_date, 1, 7)) = substr(work_date, 1, 7)))
    LIMIT 1
  `).get(tenantId, employeeId, workDate))
}

/** Касири з денною ставкою, які відкривали зміну останніми днями: кому, за який момент відкриття. */
export function cashierShiftOpenings(db: LocalDatabase, tenantId: string, sinceIso: string): Array<{ employee_id: string; full_name: string; base_rate: number; opened_at: string }> {
  return db.prepare(`
    SELECT u.id AS employee_id, u.full_name, u.base_rate, s.opened_at
    FROM shifts s
    JOIN staff_users u ON u.id = s.cashier_id AND u.tenant_id = s.tenant_id
    WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND s.opened_at >= ?
      AND u.role = 'cashier' AND u.deleted_at IS NULL AND COALESCE(u.is_active, 1) = 1
      AND u.rate_period = 'day' AND COALESCE(u.base_rate, 0) > 0
    ORDER BY s.opened_at
  `).all(tenantId, sinceIso) as any[]
}

/** Невиданий заробіток за місяці до вибраного — щоб у відомості було видно старий борг. */
export function salaryBalanceBefore(db: LocalDatabase, tenantId: string, period: string): Array<{ employee_id: string; employee_name: string; balance: number }> {
  return db.prepare(`
    SELECT p.employee_id, MAX(p.employee_name) AS employee_name,
      SUM(CASE WHEN p.type IN ('salary', 'bonus') THEN p.amount ELSE -p.amount END) AS balance
    FROM salary_payments p
    WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.period < ?
      AND NOT EXISTS (SELECT 1 FROM staff_users o WHERE o.id = p.employee_id AND o.tenant_id = p.tenant_id AND o.role = 'owner' AND o.deleted_at IS NULL)
    GROUP BY p.employee_id
    HAVING balance <> 0
  `).all(tenantId, period) as any[]
}
