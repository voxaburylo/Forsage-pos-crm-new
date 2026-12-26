import { useEffect, useState } from 'react'
import { desktopBridge } from '@/lib/desktopBridge'
import { formatMoney } from '@/lib/utils'
import type { ClosedShift } from '@/types/shift'
import { shiftTime } from './shiftTime'

/**
 * Минулі зміни під відкритими (26.12.2026, рішення власника «так»): хто, коли закрив, скільки здав, скільки лишилось і яка різниця.
 * Раніше це приходило лише в Telegram. revision — перечитати після закриття зміни на цій сторінці.
 */
export function ClosedShifts({ revision }: { revision: number }) {
  const [shifts, setShifts] = useState<ClosedShift[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [limit, setLimit] = useState(20)
  useEffect(() => {
    let alive = true
    setFailed(false)
    const read = desktopBridge()?.pos?.listClosedShifts
    // Стара збірка головного ПК списку не має — тоді блоку просто немає.
    if (!read) return
    void read(limit).then(rows => { if (alive) setShifts(rows) }).catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [revision, limit])
  if (failed && !shifts) return <p className="mt-6 text-sm text-gray-500">Минулі зміни не завантажились — оновіть програму на головному ПК або відкрийте сторінку ще раз.</p>
  if (!shifts?.length) return null
  return (
    <section className="mt-6" data-closed-shifts>
      <h2 className="mb-2 text-sm font-semibold text-gray-700">Закриті зміни</h2>
      <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
        {shifts.map(shift => (
          <li key={shift.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
            <div className="min-w-0">
              <p><span className="font-medium text-gray-900">{shift.cashier_name ?? 'касир'}</span> <span className="text-gray-600">{shiftTime(shift.opened_at)} — {shift.closed_at ? shiftTime(shift.closed_at) : '—'}</span></p>
              {shift.notes && <p className="mt-0.5 whitespace-pre-line text-xs text-gray-600">{shift.notes}</p>}
            </div>
            <p className="text-gray-700">
              здано {formatMoney(shift.handed_over)} · лишилось {shift.left_in_drawer === null ? '—' : formatMoney(shift.left_in_drawer)}
              {!!shift.variance && <strong className={shift.variance < 0 ? 'text-red-700' : 'text-blue-700'}> · {shift.variance < 0 ? 'нестача' : 'надлишок'} {formatMoney(Math.abs(shift.variance))}</strong>}
            </p>
          </li>
        ))}
      </ul>
      {shifts.length === limit && limit < 200 && <button type="button" onClick={() => setLimit(value => Math.min(200, value + 40))} className="mt-2 min-h-10 text-sm font-medium text-gray-700 underline">Показати ще</button>}
    </section>
  )
}
