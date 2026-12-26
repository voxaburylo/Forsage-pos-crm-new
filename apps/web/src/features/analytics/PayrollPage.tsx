import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useLatestRequest } from '@/hooks/useLatestRequest'
import { useScopedAction } from '@/hooks/useScopedAction'
import { useBusinessDay } from '@/hooks/useBusinessDay'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import { useListViewState } from '@/hooks/useViewNavigation'
import { payrollTireHref, validReportMonth } from '@/features/reports/reportViewContext'
import { isDesktopRuntime } from '@/lib/desktopBridge'
import { staffTransactionAmount } from '@/features/staff/staffFormModel'
import { payrollOperationLabel } from '@/features/staff/payrollOperationLabel'
import { payoutQuestion, type PayoutRow } from '@/features/staff/salaryPayoutModel'
import { ChevronLeft, ChevronRight, CreditCard, Trash2 } from 'lucide-react'
import { AnalyticsLayout as Layout } from '@/features/analytics/AnalyticsLayout'
import { Button, Card, Modal } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { adminApi, ROLE_LABELS } from '@/features/admin/adminApi'
import type { AdminUser, UserRole } from '@/features/admin/adminApi'
import { staffApi } from '@/features/staff/staffApi'
import type { DailySummary, EmployeeSummary, SalaryPayment, SalaryFundSource } from '@/features/staff/staffApi'
import { shiftApi } from '@/features/pos/shiftApi'
import { formatMoney } from '@/lib/utils'
import { businessDateKey, formatBusinessDate, formatBusinessDateTime, shiftBusinessMonth } from '@/lib/businessDate'

type OperationType = SalaryPayment['type']
type PaymentMethod = SalaryPayment['method']
const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'Готівка',
  card: 'Картка',
  transfer: 'Переказ',
}

function currentPeriod(): string {
  return businessDateKey().slice(0, 7)
}

function localDate(): string {
  return businessDateKey()
}

function periodLabel(period: string): string {
  const [year, month] = period.split('-').map(Number)
  return new Date(year, month - 1, 1).toLocaleDateString('uk-UA', { month: 'long', year: 'numeric' })
}

export default function PayrollPage() {
  const [searchParams] = useSearchParams()
  const businessDay = useBusinessDay()
  const [savedPeriod, setPeriod] = useListViewState('payroll.period', currentPeriod)
  const [requestedPeriod, setRequestedPeriod] = useState(() => {
    const requested = searchParams.get('period') ?? ''
    return validReportMonth(requested) ? requested : null
  })
  const period = requestedPeriod ?? savedPeriod
  useEffect(() => {
    if (!requestedPeriod) return
    setPeriod(requestedPeriod); setRequestedPeriod(null)
  }, [requestedPeriod, setPeriod])
  const [requestedEmployee, setRequestedEmployee] = useState(() => searchParams.get('employee'))
  const [users, setUsers] = useState<AdminUser[]>([])
  const [summary, setSummary] = useState<EmployeeSummary[]>([])
  const [payments, setPayments] = useState<SalaryPayment[]>([])
  const [daily, setDaily] = useState<DailySummary[]>([])
  const [payouts, setPayouts] = useState<PayoutRow[]>([])
  const [selected, setSelected] = useState<AdminUser | null>(null)
  const [loading, setLoading] = useState(true)
  const action = useScopedAction(JSON.stringify([period, selected?.id]))
  const saving = action.busy
  const canWrite = isDesktopRuntime()
  const [loadError, setLoadError] = useState('')
  const [loadedPeriod, setLoadedPeriod] = useState<string | null>(null)
  const [loadedDailyDate, setLoadedDailyDate] = useState<string | null>(null)
  const ready = !loading && !loadError && loadedPeriod === period
    && loadedDailyDate === businessDay && loadedDailyDate === localDate()
  const [historyLimit, setHistoryLimit] = useState(50)
  useEffect(() => { setHistoryLimit(50) }, [selected?.id, period])
  const [form, setForm] = useState({
    type: 'advance' as OperationType,
    method: 'cash' as PaymentMethod,
    amount: '',
    note: '',
  })
  useUnsavedChanges(Boolean(selected && (form.amount || form.note || form.type !== 'advance' || form.method !== 'cash')), saving)

  const requests = useLatestRequest([period, businessDay])
  const load = useCallback(async () => {
    // Old action callbacks must refresh today's data, not their captured day.
    const workDate = localDate()
    const latest = requests.begin()
    const isCurrent = () => latest() && workDate === localDate()
    setSummary([]); setPayments([]); setDaily([]); setPayouts([])
    setLoading(true)
    setLoadError('')
    setLoadedPeriod(null)
    setLoadedDailyDate(null)
    try {
      const [usersResult, summaryResult, paymentsResult, dailyResult, payoutRows] = await Promise.all([
        adminApi.listUsers(true),
        staffApi.summary(period),
        staffApi.listSalary(period),
        staffApi.dailySummary(workDate),
        canWrite ? staffApi.payoutList(workDate) : [],
      ])
      if (!isCurrent()) return
      setUsers((usersResult.data ?? []).filter((user) => !user.deleted_at && user.role !== 'owner'))
      setSummary(summaryResult.data ?? [])
      setPayments(paymentsResult.data ?? [])
      setDaily(dailyResult.data ?? [])
      setPayouts(payoutRows)
      setLoadedPeriod(period)
      setLoadedDailyDate(workDate)
    } catch (error) {
      if (isCurrent()) {
        const message = error instanceof Error ? error.message : 'Не вдалося завантажити зарплату'
        setLoadError(message)
        toast.error(message)
      }
    } finally {
      if (isCurrent()) setLoading(false)
    }
  }, [period, businessDay, requests, canWrite])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!ready || !requestedEmployee) return
    const employee = users.find(user => user.id === requestedEmployee)
    if (employee) setSelected(employee)
    // Consume the link once: refreshing data must not reopen a closed form.
    setRequestedEmployee(null)
  }, [ready, requestedEmployee, users])

  const summaryByEmployee = useMemo(
    () => new Map(summary.map((row) => [row.employee_id, row])),
    [summary],
  )
  const selectedSummary = selected ? summaryByEmployee.get(selected.id) : undefined
  const selectedDaily = selected ? daily.find((row) => row.employee_id === selected.id) : undefined
  // Скільки видасть кнопка: усе невидане. Шиномонтажнику — лише за день робіт, його в списку видач немає.
  const selectedPayout = selected ? payouts.find((row) => row.employee_id === selected.id) : undefined
  const selectedPayments = selected ? payments.filter((row) => row.employee_id === selected.id) : []
  const totals = summary.reduce(
    (result, row) => ({
      earned: result.earned + Number(row.earned ?? 0),
      paid: result.paid + Number(row.paid ?? 0),
      balance: result.balance + Number(row.balance ?? 0),
    }),
    { earned: 0, paid: 0, balance: 0 },
  )

  function shiftPeriod(delta: number) {
    if (action.isBusy()) return
    setSelected(null)
    setPeriod(shiftBusinessMonth(period, delta))
  }

  function openEmployee(user: AdminUser) {
    if (action.isBusy() || !ready) return
    setForm({ type: 'advance', method: 'cash', amount: '', note: '' })
    setSelected(user)
  }

  async function currentShiftId(): Promise<string> {
    const result = await shiftApi.current()
    const shiftId = (result as { data?: { id?: string } })?.data?.id
    if (!shiftId) throw new Error('Спочатку відкрийте касову зміну')
    return shiftId
  }

  async function createOperation() {
    const workDate = localDate()
    if (!selected || !canWrite || !ready || loadedDailyDate !== workDate) return
    const attempt = action.begin()
    if (!attempt) return
    try {
      const amount = staffTransactionAmount(form.amount)
      const shiftId = form.type === 'advance' && form.method === 'cash'
        ? await currentShiftId()
        : null
      if (!attempt.isCurrent()) return
      await staffApi.createSalary({
        employee_id: selected.id,
        employee_name: selected.full_name || selected.email,
        amount,
        type: form.type,
        method: form.type === 'advance' ? form.method : 'cash',
        period,
        note: form.note.trim() || null,
        shift_id: shiftId,
        work_date: workDate,
      })
      if (!attempt.isCurrent()) return
      setForm((value) => ({ ...value, amount: '', note: '' }))
      toast.success('Операцію збережено')
      await load()
    } catch (error) {
      if (attempt.isCurrent()) toast.error(error instanceof Error ? error.message : 'Не вдалося зберегти операцію')
    } finally {
      attempt.finish()
    }
  }

  async function payDaily(fundSource: SalaryFundSource) {
    const workDate = localDate()
    if (!selected || !canWrite || !ready || loadedDailyDate !== workDate) return
    const attempt = action.begin()
    if (!attempt) return
    try {
      const shiftId = await currentShiftId()
      if (!attempt.isCurrent()) return
      if (!window.confirm(payoutQuestion({ employee_name: selected.full_name || selected.email, due: selectedPayout?.due ?? selectedDaily?.balance ?? 0 }, fundSource))) return
      const result = await staffApi.dailyPayout({
        employee_id: selected.id,
        employee_name: selected.full_name || selected.email,
        method: 'cash',
        fund_source: fundSource,
        shift_id: shiftId,
        work_date: workDate,
        ...(selectedPayout ? { expected_amount: selectedPayout.due } : {}),
      })
      if (!attempt.isCurrent()) return
      toast.success('Виплачено ' + formatMoney(result.data.amount))
      await load()
    } catch (error) {
      if (attempt.isCurrent()) toast.error(error instanceof Error ? error.message : 'Не вдалося провести виплату')
    } finally {
      attempt.finish()
    }
  }

  async function deleteOperation(payment: SalaryPayment) {
    if (!canWrite || !ready || loadedDailyDate !== localDate()) return
    const attempt = action.begin()
    if (!attempt) return
    try {
      const returnsCash = payment.type === 'advance' && payment.method === 'cash'
      if (!window.confirm(`Скасувати: ${payment.employee_name || selected?.full_name || 'працівник'} — ${payrollOperationLabel(payment)}, ${formatMoney(payment.amount)}?`
        + (returnsCash ? (payment.fund_source === 'owner_funds' ? '\n\nВнесок власника теж скасується, залишок каси не зміниться.' : `\n\nУ касу повернеться ${formatMoney(payment.amount)}.`) : ''))) return
      await staffApi.deleteSalary(payment.id)
      if (!attempt.isCurrent()) return
      toast.success('Операцію скасовано')
      await load()
    } catch (error) {
      if (attempt.isCurrent()) toast.error(error instanceof Error ? error.message : 'Не вдалося скасувати операцію')
    } finally {
      attempt.finish()
    }
  }

  return (
    <Layout title="Зарплата та виплати">
      <div className="mb-4 flex items-center gap-2">
        <button aria-label="Попередній місяць" disabled={saving} onClick={() => shiftPeriod(-1)} className="rounded-lg border border-gray-200 bg-white p-2 hover:bg-gray-50"><ChevronLeft size={16} /></button>
        <input type="month" aria-label="Місяць зарплати" title={periodLabel(period)} value={period} disabled={saving}
          onChange={event => { if (!action.isBusy() && /^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value) && Number(event.target.value.slice(0, 4)) > 0) { setSelected(null); setPeriod(event.target.value) } }}
          className="analytics-month-label rounded-lg border border-gray-200 bg-white px-3 py-2 text-center" />
        <button aria-label="Наступний місяць" disabled={saving} onClick={() => shiftPeriod(1)} className="rounded-lg border border-gray-200 bg-white p-2 hover:bg-gray-50"><ChevronRight size={16} /></button>
      </div>

      <div className="mb-5 grid grid-cols-3 gap-2 sm:gap-3">
        <Card padding="none" className="min-w-0 px-2.5 py-2 sm:p-4"><p className="text-xs text-gray-500">Нараховано</p><p className="mt-1 text-sm font-bold text-gray-900 [overflow-wrap:anywhere] sm:text-2xl">{ready ? formatMoney(totals.earned) : '—'}</p></Card>
        <Card padding="none" className="min-w-0 px-2.5 py-2 sm:p-4"><p className="text-xs text-gray-500">Виплачено</p><p className="mt-1 text-sm font-bold text-blue-700 [overflow-wrap:anywhere] sm:text-2xl">{ready ? formatMoney(totals.paid) : '—'}</p></Card>
        <Card padding="none" className="min-w-0 px-2.5 py-2 sm:p-4"><p className="text-xs text-gray-500">До виплати</p><p className="mt-1 text-sm font-bold text-amber-700 [overflow-wrap:anywhere] sm:text-2xl">{ready ? formatMoney(totals.balance) : '—'}</p></Card>
      </div>

      <Card padding="none">
        <div className="overflow-auto">
          <table className="payroll-table w-full min-w-[720px] text-sm">
            <thead className="bg-gray-50 text-xs text-gray-500">
              <tr><th className="px-4 py-3 text-left">Працівник</th><th className="px-2 py-3 text-left">Роль</th><th className="px-2 py-3 text-right">Нараховано</th><th className="px-2 py-3 text-right">Виплачено</th><th className="px-2 py-3 text-right">До виплати</th><th className="px-4 py-3 text-right"></th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-gray-400">Завантаження…</td></tr>
              ) : loadError ? (
                <tr><td colSpan={6} className="px-4 py-6 text-center"><p role="alert" className="text-red-700">Дані зарплати недоступні: {loadError}</p><Button variant="secondary" onClick={() => { if (!action.isBusy()) void load() }}>Повторити завантаження</Button></td></tr>
              ) : users.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-gray-400">Працівників не знайдено</td></tr>
              ) : users.map((user) => {
                const row = summaryByEmployee.get(user.id)
                return (
                  <tr key={user.id} className="hover:bg-gray-50">
                    <td data-label="Працівник" className="payroll-name px-4 py-3 font-semibold text-gray-900">{user.full_name || user.email}{!user.is_active && <span className="ml-2 text-xs font-normal text-gray-500">Неактивний</span>}</td>
                    <td data-label="Роль" className="payroll-role px-2 py-3 text-gray-500">{ROLE_LABELS[user.role as UserRole] ?? user.role}</td>
                    <td data-label="Нараховано" className="px-2 py-3 text-right">{formatMoney(row?.earned ?? 0)}</td>
                    <td data-label="Виплачено" className="px-2 py-3 text-right">{formatMoney(row?.paid ?? 0)}</td>
                    <td data-label="До виплати" className={`px-2 py-3 text-right font-bold ${row?.balance ? 'text-amber-700' : 'text-gray-400'}`}>{formatMoney(row?.balance ?? 0)}
                      {!!row?.penalty && <span className="block text-xs font-normal text-gray-500">штраф {formatMoney(row.penalty)}</span>}
                      {!!row?.balance_before && <span className="block text-xs font-normal text-gray-500">ще за минулі місяці {formatMoney(row.balance_before)}</span>}</td>
                    <td data-label="" className="payroll-action px-4 py-3 text-right"><Button size="sm" disabled={saving || !ready} variant="secondary" onClick={() => openEmployee(user)}><CreditCard size={14} /> Операції</Button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={!!selected} onClose={() => { if (!action.isBusy()) setSelected(null) }} title={selected?.full_name || 'Виплати'} size="xl">
        {selected && (
          <div className="space-y-5">
            {selected.role === 'tire_worker' && <Link
              to={payrollTireHref(selected.id, period)}
              aria-disabled={saving} onClick={event => { if (action.isBusy()) event.preventDefault() }}
              className="block rounded-lg border border-yellow-300 bg-yellow-50 px-4 py-3 text-sm font-semibold text-gray-900">
              Роботи, чеки та розрахунок зарплати — {periodLabel(period)} →
            </Link>}
            {!ready && <p role="status" className="text-sm text-amber-800">{loadError ? 'Не вдалося оновити дані. Закрийте вікно та повторіть завантаження; збережена операція не скасовується.' : 'Оновлюємо розрахунок зарплати…'}</p>}
            {ready && <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Card><p className="text-xs text-gray-400">Нараховано</p><strong>{formatMoney(selectedSummary?.earned ?? 0)}</strong></Card>
              <Card><p className="text-xs text-gray-400">Виплачено</p><strong>{formatMoney(selectedSummary?.paid ?? 0)}</strong></Card>
              <Card><p className="text-xs text-gray-400">До виплати</p><strong className={selectedSummary?.balance ? 'text-amber-700' : 'text-gray-400'}>{formatMoney(selectedSummary?.balance ?? 0)}</strong>{!!selectedSummary?.penalty && <p className="text-xs text-gray-500">штраф {formatMoney(selectedSummary.penalty)}</p>}</Card>
              <Card>{selectedPayout
                ? <><p className="text-xs text-gray-400">Видати зараз</p><strong>{formatMoney(selectedPayout.due)}</strong></>
                : <><p className="text-xs text-gray-400">Сьогодні</p><strong>{formatMoney(selectedDaily?.balance ?? 0)}</strong></>}</Card>
            </div>}
            {canWrite ? <fieldset disabled={saving || !ready} className="min-w-0 space-y-3">
            {selected.role === 'tire_worker' && <p className="text-xs text-gray-500">За минулий день видають у звіті «Роботи, чеки та розрахунок зарплати».</p>}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Button loading={saving} disabled={selectedPayout?.due === 0} onClick={() => payDaily('cashbox')}>Видати з каси</Button>
              <Button loading={saving} disabled={selectedPayout?.due === 0} variant="secondary" onClick={() => payDaily('owner_funds')}>Видати коштами власника</Button>
            </div>
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-gray-200 bg-gray-50 p-4 sm:grid-cols-2">
              <select value={form.type} onChange={(event) => setForm((value) => ({ ...value, type: event.target.value as OperationType }))} className="rounded-lg border border-gray-200 bg-white px-3 py-2"><option value="salary">Нарахувати ставку</option><option value="bonus">Премія</option><option value="advance">Виплата / аванс</option><option value="penalty">Штраф</option></select>
              {form.type === 'advance' && <select aria-label="Спосіб виплати" value={form.method} onChange={(event) => setForm((value) => ({ ...value, method: event.target.value as PaymentMethod }))} className="rounded-lg border border-gray-200 bg-white px-3 py-2"><option value="cash">Готівка</option><option value="card">Картка</option><option value="transfer">Переказ</option></select>}
              <input inputMode="decimal" value={form.amount} onChange={(event) => setForm((value) => ({ ...value, amount: event.target.value }))} placeholder="Сума, грн" className="rounded-lg border border-gray-200 bg-white px-3 py-2" />
              <input value={form.note} onChange={(event) => setForm((value) => ({ ...value, note: event.target.value }))} placeholder="Примітка" className="rounded-lg border border-gray-200 bg-white px-3 py-2" />
              <Button loading={saving} variant="secondary" onClick={createOperation} className="sm:col-span-2">Зберегти операцію</Button>
            </div>
            </fieldset> : <p className="text-sm text-gray-500">У вебверсії доступний лише перегляд. Виплати та зміни виконуйте в локальній програмі.</p>}
            <div>
              <h3 className="mb-2 text-sm font-bold text-gray-900">Операції за місяць</h3>
              <div className="analytics-operation-history max-h-64 divide-y divide-gray-100 overflow-auto rounded-xl border border-gray-200">
                {!ready ? <p className="px-4 py-8 text-center text-sm text-gray-400">Історія операцій ще не завантажена.</p> : selectedPayments.length === 0 ? (
                  <p className="px-4 py-8 text-center text-sm text-gray-400">Операцій за цей місяць немає</p>
                ) : selectedPayments.slice(0, historyLimit).map((payment) => {
                  const effect = payment.type === 'advance' || payment.type === 'penalty' ? -payment.amount : payment.amount
                  return (
                  <div key={payment.id} className="analytics-payment-row flex items-center justify-between gap-3 px-4 py-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-900">{payrollOperationLabel(payment)}</p>
                      <p className="text-xs text-gray-400">
                        {formatBusinessDateTime(payment.created_at)}{payment.type === 'advance' ? ` · ${payment.fund_source === 'owner_funds' ? 'коштами власника' : PAYMENT_LABELS[payment.method]}` : ''}
                        {payment.note ? ` · ${payment.note}` : ''}
                      </p>
                      {selected.role === 'tire_worker' && payment.work_date && <Link
                        to={payrollTireHref(selected.id, period, payment.work_date)}
                        aria-disabled={saving} onClick={event => { if (action.isBusy()) event.preventDefault() }}
                        className="text-xs text-blue-700 underline">День робіт: {formatBusinessDate(payment.work_date)}</Link>}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <strong className={effect < 0 ? 'text-red-500' : 'text-green-600'}>{effect < 0 ? '−' : '+'}{formatMoney(Math.abs(effect))}</strong>
                      {canWrite && payment.can_delete !== 0 && <button type="button" disabled={saving || !ready} onClick={() => deleteOperation(payment)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-500 hover:bg-red-50"
                        title="Скасувати операцію">
                        <Trash2 size={15} />
                      </button>}
                    </div>
                  </div>
                  )
                })}
              </div>
              {ready && <p className="mt-2 text-xs text-gray-500">Показано {Math.min(historyLimit, selectedPayments.length)} з {selectedPayments.length}</p>}
              {ready && historyLimit < selectedPayments.length && <Button type="button" variant="secondary" onClick={() => setHistoryLimit(value => value + 50)}>Показати ще 50</Button>}
            </div>
          </div>
        )}
      </Modal>
    </Layout>
  )
}
