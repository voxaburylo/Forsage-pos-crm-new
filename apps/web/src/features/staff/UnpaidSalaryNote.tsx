import { useEffect, useState } from 'react'
import { formatMoney } from '@/lib/utils'
import { staffApi } from './staffApi'
import type { PayoutRow } from './salaryPayoutModel'

/** Перед закриттям зміни: кому ще не видано. Після закриття виплатити з цієї каси вже не можна (26.12.2026, п. 15). */
export function UnpaidSalaryNote() {
  const [rows, setRows] = useState<PayoutRow[]>([])
  useEffect(() => {
    let cancelled = false
    // Не прочиталось — закриттю зміни не заважаємо.
    Promise.resolve().then(() => staffApi.payoutList()).then(list => { if (!cancelled) setRows(list.filter(row => row.due > 0)) }).catch(() => {})
    return () => { cancelled = true }
  }, [])
  if (!rows.length) return null
  return (
    <div className="rounded-xl border border-amber-500/40 px-4 py-3 text-sm text-amber-100" data-unpaid-salary>
      Зарплату ще не видано: {rows.map(row => `${row.employee_name} — ${formatMoney(row.due)}`).join(', ')}
    </div>
  )
}
