import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Card } from '@/components/ui'
import { Layout } from '@/components/Layout'
import { toast } from '@/components/ui/Toast'
import { isDesktopRuntime } from '@/lib/desktopBridge'
import { businessDateKey } from '@/lib/businessDate'
import { useBusinessDay } from '@/hooks/useBusinessDay'
import { useAuthStore } from '@/stores/authStore'
import { formatMoney } from '@/lib/utils'
import { shiftApi } from '@/features/pos/shiftApi'
import { staffApi, type SalaryFundSource } from './staffApi'
import { type PayoutRow, payoutDetails, payoutErrorText, payoutQuestion, payoutTotal } from './salaryPayoutModel'

/**
 * 23.11.2026 (власник): «Видати зарплату» — для касира й менеджера наприкінці дня, перед закриттям зміни.
 * Лише видача заробленого з власної зміни; ставки, історія й правки — у власника («Зарплата»).
 * Гроші — тільки на касі: через веб виплата закрита (як і всі касові операції).
 */
export default function SalaryPayoutPage() {
  const [rows, setRows] = useState<PayoutRow[] | null>(null)
  // null — зміну не відкрито; undefined — ще не прочитано.
  const [cash, setCash] = useState<number | null | undefined>(undefined)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const workDate = useBusinessDay()
  const role = useAuthStore(state => (state.session?.user?.app_metadata?.role as string | undefined) ?? '')

  const load = useCallback(async () => {
    setError('')
    try {
      const [list, shift] = await Promise.all([staffApi.payoutList(businessDateKey()), shiftApi.current({ silent: true })])
      setRows(list)
      setCash(shift.data?.id ? (await shiftApi.expectedCash({ silent: true })).data.expected_amount : null)
    } catch (reason) {
      setRows(null)
      setError(reason instanceof Error ? reason.message : 'Не вдалося завантажити список')
    }
  }, [])
  useEffect(() => { if (isDesktopRuntime()) void load() }, [load, workDate])

  async function pay(row: PayoutRow, fundSource: SalaryFundSource) {
    if (busy) return
    setBusy(row.employee_id)
    try {
      const { data: shift } = await shiftApi.current({ silent: true })
      if (!shift?.id) { toast.error('Спочатку відкрийте касову зміну'); return }
      if (!window.confirm(payoutQuestion(row, fundSource))) return
      const result = await staffApi.dailyPayout({
        employee_id: row.employee_id, employee_name: row.employee_name, method: 'cash',
        fund_source: fundSource, shift_id: shift.id, work_date: businessDateKey(), expected_amount: row.due,
      })
      toast.success(`Видано ${row.employee_name}: ${formatMoney(result.data.amount)}`)
    } catch (reason) {
      toast.error(payoutErrorText(reason instanceof Error ? reason.message : 'Не вдалося видати зарплату'))
    } finally {
      // І після відмови: стара сума з кнопкою підштовхувала видати вдруге.
      await load()
      setBusy(null)
    }
  }

  if (!isDesktopRuntime()) {
    return <Layout title="Видати зарплату"><Card padding="sm" className="max-w-4xl text-sm text-gray-700">Зарплату видають лише на касі: гроші через веб закрито.</Card></Layout>
  }
  // 25.11.2026 (власник: «из этого окна выйти нельзя никак»): сторінка була без загальної рамки — без меню й «Назад».
  return (
    <Layout title="Видати зарплату">
      <div className="max-w-4xl space-y-4">
        {cash === null && (
          <Card padding="sm" className="border-amber-200 bg-amber-50 text-sm text-amber-900">
            Щоб видати зарплату, відкрийте свою зміну в розділі <Link to="/pos" className="font-semibold underline">«Каса»</Link>.
          </Card>
        )}
        {error && <Card padding="sm"><p role="alert" className="text-sm text-red-700">{error}</p><Button className="mt-2" size="sm" variant="secondary" onClick={() => void load()}>Повторити</Button></Card>}
        {!rows && !error && <p role="status" className="text-sm text-gray-500">Завантаження…</p>}
        {rows && (
          <Card padding="none">
            <div className="divide-y divide-gray-100">
              {rows.length === 0 && <p className="p-4 text-sm text-gray-500">Немає працівників для виплати.</p>}
              {rows.map(row => (
                <div key={row.employee_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_8rem_17rem]" data-payout-row={row.employee_id}>
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900 [overflow-wrap:anywhere]">{row.employee_name}</p>
                    <p className="text-xs text-gray-500">{payoutDetails(row)}</p>
                  </div>
                  <p className={`text-right text-lg font-bold tabular-nums ${row.due > 0 ? 'text-gray-900' : 'text-gray-400'}`}>{row.due > 0 ? formatMoney(row.due) : row.paid > 0 ? 'видано' : '—'}</p>{/* 17.12.2026: «видано» лише коли справді видавали; нічого не заробив — прочерк. */}
                  {row.due > 0 && (
                    <div className="col-span-2 flex gap-2 md:col-span-1 md:justify-end">
                      <Button size="sm" loading={busy === row.employee_id} disabled={!!busy || cash == null} onClick={() => void pay(row, 'cashbox')}>З каси</Button>
                      <Button size="sm" variant="secondary" disabled={!!busy || cash == null} onClick={() => void pay(row, 'owner_funds')}>Коштами власника</Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
            {rows.length > 0 && (
              <p className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-gray-200 px-4 py-3 text-sm text-gray-700">
                <span>{cash != null && <>У вашій касі: <b className="tabular-nums">{formatMoney(cash)}</b></>}</span>
                <span>Разом до видачі: <b className="tabular-nums">{formatMoney(payoutTotal(rows))}</b></span>
              </p>
            )}
          </Card>
        )}
        {role !== 'manager' && (
          <p className="text-sm text-gray-600">Шиномонтажникам видають у <Link to="/analytics/sales?tab=tire" className="font-semibold text-blue-700 underline">звіті шиномонтажу</Link> — за день робіт.</p>
        )}
      </div>
    </Layout>
  )
}
