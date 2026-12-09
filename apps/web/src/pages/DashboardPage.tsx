import { OptionSelect } from '@/components/OptionSelect'
import { useState, useEffect, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, ClipboardList, Receipt, TrendingUp } from 'lucide-react'
import { api } from '@/lib/api'
import { AnalyticsLayout as Layout } from '@/features/analytics/AnalyticsLayout'
import { Card, Button } from '@/components/ui'
import { formatMoney } from '@/lib/utils'
import { useAuthStore } from '@/stores/authStore'
import { desktopBridge } from '@/lib/desktopBridge'
import { ShiftReminder } from '@/components/ShiftReminder'
import { MorningBrief } from '@/components/MorningBrief'
import { businessDateKey, businessDateRangeUtc } from '@/lib/businessDate'
import { staffApi } from '@/features/staff/staffApi'
import { ExternalBackupReminder } from '@/features/settings/ExternalBackupReminder'
import { RemoteShiftsCard } from '@/features/tillCommands/RemoteShiftsCard'
import { parseDashboardData, parseDashboardTires, type DashboardData as Analytics, type DashboardTireWorker } from '@/features/analytics/dashboardData'



type Period = 'today' | 'week' | 'month' | 'date'
type QuickPeriod = Exclude<Period, 'date'>

function getRange(period: Period, selectedDate: string): { startDate: string; endDate: string } {
  if (period === 'date') return { startDate: selectedDate, endDate: selectedDate }
  const end = businessDateKey(new Date())
  if (period === 'today') return { startDate: end, endDate: end }
  if (period === 'week') {
    const start = new Date(`${end}T12:00:00.000Z`)
    start.setUTCDate(start.getUTCDate() - 6)
    return { startDate: start.toISOString().slice(0, 10), endDate: end }
  }
  return { startDate: `${end.slice(0, 8)}01`, endDate: end }
}

const PERIOD_LABELS: Record<QuickPeriod, string> = { today: 'Сьогодні', week: '7 днів', month: 'Цей місяць' }

/** Людська причина відмови (текст програми українською); технічні й порожні повідомлення не показуємо. */
export function dashboardFailureReason(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : ''
  return message && /[а-яіїєґ]/i.test(message) && message.length <= 300 ? ' Причина: ' + message : ''
}

export default function DashboardPage() {
  const navigate = useNavigate()
  // Прибуток — тільки власнику/адміну; менеджер бачить виторг і чеки
  const role = useAuthStore((s) => (s.session?.user?.app_metadata?.role as string) ?? 'cashier')
  const canSeeProfit = ['owner', 'admin'].includes(role)
  const [period, setPeriod] = useState<Period>('today')
  const [selectedDate, setSelectedDate] = useState(() => businessDateKey(new Date()))
  const [analytics, setAnalytics] = useState<Analytics | null>(null)
  const [lowStock, setLowStock] = useState(0)
  const [overdueCount, setOverdueCount] = useState(0)
  const [debt, setDebt] = useState({ count: 0, total: 0 })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [tireStatus, setTireStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const loadSequenceRef = useRef(0)
  const [tireWorkers, setTireWorkers] = useState<DashboardTireWorker[]>([])

  const range = useMemo(() => getRange(period, selectedDate), [period, selectedDate])

  useEffect(() => {
    const requestId = ++loadSequenceRef.current
    let cancelled = false
    const isCurrent = () => !cancelled && requestId === loadSequenceRef.current
    async function load() {
      setLoading(true)
      setLoadError(null)
      setAnalytics(null)
      setLowStock(0)
      setOverdueCount(0)
      setDebt({ count: 0, total: 0 })
      setTireWorkers([])
      setTireStatus('loading')
      try {
        const desktop = desktopBridge()
        if (canSeeProfit && range.startDate === range.endDate) {
          void staffApi.tireServiceReport(range.startDate)
            .then(({ data }) => {
              const workers = parseDashboardTires(data)
              if (isCurrent()) { setTireWorkers(workers); setTireStatus('ready') }
            })
            .catch(() => { if (isCurrent()) setTireStatus('error') })
        }
        if (desktop?.pos?.dashboardSummary) {
          const saleDateRange = businessDateRangeUtc(range.startDate, range.endDate)
          const summary = await desktop.pos.dashboardSummary({
            date_from: saleDateRange.from,
            date_to: saleDateRange.to,
          })
          if (!isCurrent()) return
          const data = parseDashboardData({ ...summary.analytics, inventory: summary.inventory,
            low_stock: summary.low_stock, overdue_count: summary.overdue_count, debt: summary.debt }, { ...range, canSeeProfit })
          setAnalytics(data)
          setLowStock(data.low_stock)
          setOverdueCount(data.overdue_count)
          setDebt(data.debt)
          return
        }
        // An older desktop bridge cannot produce a complete return-aware report.
        // Do not silently fall back to a partial sales list or an online copy.
        if (desktop) throw new Error('DESKTOP_UPDATE_REQUIRED')
        const response = await api.get<{ data: Analytics }>(
          `/api/v1/analytics/dashboard?startDate=${range.startDate}&endDate=${range.endDate}`,
        )
        if (!isCurrent()) return
        const data = parseDashboardData(response.data, { ...range, canSeeProfit })
        setAnalytics(data)
        setLowStock(data.low_stock)
        setOverdueCount(data.overdue_count)
        setDebt(data.debt)
      } catch (error) {
        if (isCurrent()) {
          setAnalytics(null)
          setLoadError(error instanceof Error && error.message === 'DESKTOP_UPDATE_REQUIRED'
            ? 'Оновіть локальну програму. Ця версія не може сформувати повну статистику.'
            : error instanceof Error && /INCOMPLETE_DASHBOARD|Дані статистики неповні/.test(error.message)
              ? 'Дані статистики за цей період неповні або неузгоджені. Суми не показано. Потрібна перевірка чеків і повернень.'
            // 22.11.2026: на ПК менеджера статистика приходить з головного ПК — причину відмови показуємо, а не ховаємо.
            : 'Не вдалося завантажити статистику. Суми не показано, щоб не видати неповні дані за нулі. Відкрийте розділ повторно.'
              + dashboardFailureReason(error))
        }
      } finally {
        if (isCurrent()) setLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [range, canSeeProfit])

  const d = analytics
  const tireTotals = tireWorkers.reduce((sum, worker) => ({
    services_qty: sum.services_qty + Number(worker.services_qty ?? 0),
    service_revenue: sum.service_revenue + Number(worker.service_revenue ?? 0),
    due: sum.due + Number(worker.due ?? 0),
  }), { services_qty: 0, service_revenue: 0, due: 0 })

  return (
    <Layout title="Статистика">
      {/* Period selector */}
      <div className="flex gap-2 mb-6 flex-wrap">
        {/* 21.11.2026: менеджер бачить продажі за день, без виручки за тиждень/місяць. */}
        {/* 05.12.2026 (власник: «вибір — випадаючим меню»): період — список; день обирається датою поруч. */}
        <OptionSelect value={period} onChange={setPeriod} label="Період" className="h-9 text-sm" data-dashboard-period
          options={[
            ...(Object.keys(PERIOD_LABELS) as QuickPeriod[]).filter((p) => canSeeProfit || p === 'today').map((p) => ({ id: p as Period, label: PERIOD_LABELS[p] })),
            { id: 'date' as Period, label: 'Обраний день' },
          ]} />
        <label className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium ${
          period === 'date' ? 'border-yellow-400 bg-yellow-50 text-black' : 'border-gray-200 bg-white text-gray-600'
        }`}>
          <span className="whitespace-nowrap">За день</span>
          <input
            type="date"
            aria-label="Дата продажів"
            value={selectedDate}
            max={businessDateKey(new Date())}
            onChange={(event) => {
              if (!event.target.value) return
              setSelectedDate(event.target.value)
              setPeriod('date')
            }}
            className="min-w-0 bg-transparent font-semibold text-gray-900 outline-none"
          />
        </label>
        <span className="text-xs text-gray-400 self-center ml-auto hidden sm:block whitespace-nowrap">
          {range.startDate} — {range.endDate}
        </span>
      </div>

      {canSeeProfit && <MorningBrief />}
      <ShiftReminder />
      {canSeeProfit && <ExternalBackupReminder />}
      {/* 21.11.2026: у вебі власник бачить відкриті зміни каси й може закрити забуту. */}
      {canSeeProfit && !desktopBridge() && <RemoteShiftsCard />}
      {loadError ? (
        <p role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{loadError}</p>
      ) : <>
      {canSeeProfit && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 md:gap-4 mb-6">
        <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4 shadow-sm"><div className="text-xs font-semibold text-indigo-700 uppercase tracking-wider">Товарів на складі</div><div className="mt-2 text-2xl font-bold text-indigo-950">{loading ? '—' : formatMoney(d?.inventory?.retail_value ?? 0)}</div><div className="text-xs text-indigo-700 mt-1">за ціною продажу</div></div>
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 shadow-sm"><div className="text-xs font-semibold text-slate-600 uppercase tracking-wider">Собівартість залишків</div><div className="mt-2 text-2xl font-bold text-slate-900">{loading ? '—' : formatMoney(d?.inventory?.purchase_value ?? 0)}</div><div className="text-xs text-slate-600 mt-1">закупівельна вартість</div></div>
      </div>}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4 mb-6 md:mb-8">
        {[
          { label: 'Продажі після повернень', value: d?.total_revenue ?? 0, color: 'bg-emerald-50 border-emerald-200', iconColor: 'text-emerald-600', icon: Receipt },
          ...(canSeeProfit ? [{ label: 'Валовий прибуток', value: d?.gross_profit ?? 0, color: 'bg-blue-50 border-blue-200', iconColor: 'text-blue-600', icon: TrendingUp }] : []),
          { label: 'Кількість чеків', value: d?.total_receipts ?? 0, color: 'bg-purple-50 border-purple-200',   iconColor: 'text-purple-600',  icon: ClipboardList, raw: true },
          { label: 'Середній чек',    value: d?.average_receipt ?? 0, color: 'bg-amber-50 border-amber-200',   iconColor: 'text-amber-600',   icon: Receipt },
        ].map(({ label, value, color, iconColor, icon: Icon, raw }) => (
          <div key={label} className={`${color} border rounded-2xl p-3 md:p-5 shadow-sm`}>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wider leading-tight">{label}</span>
              <Icon size={16} className={`${iconColor} shrink-0`} />
            </div>
            <div className="text-xl md:text-3xl font-bold text-gray-900 truncate">
              {loading ? <span className="text-gray-300">—</span> : raw ? value.toLocaleString('uk-UA') : formatMoney(value)}
            </div>
          </div>
        ))}
      </div>

      {canSeeProfit && range.startDate === range.endDate && (
        <Card padding="none" className="mb-6">
          <div className="flex flex-col gap-2 border-b border-gray-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="font-bold text-gray-900">Шиномонтаж · {range.startDate}</h3>
              <p className="text-xs text-gray-500">Роботи й зарплата кожного працівника за день</p>
            </div>
            <div className="flex gap-4 text-sm">
              <span>Послуг: <strong>{tireStatus === 'ready' ? tireTotals.services_qty : '—'}</strong></span>
              <span>Виручка: <strong>{tireStatus === 'ready' ? formatMoney(tireTotals.service_revenue) : '—'}</strong></span>
              <span className="text-cyan-700">До виплати: <strong>{tireStatus === 'ready' ? formatMoney(tireTotals.due) : '—'}</strong></span>
            </div>
          </div>
          {tireStatus !== 'ready' ? (
            <div role={tireStatus === 'error' ? 'alert' : undefined} className="px-4 py-7 text-center text-sm text-gray-500">
              {tireStatus === 'error' ? 'Не вдалося завантажити дані шиномонтажу' : 'Завантаження даних шиномонтажу…'}
            </div>
          ) : tireWorkers.length === 0 ? (
            <div className="px-4 py-7 text-center text-sm text-gray-400">
              Працівників шиномонтажу ще не налаштовано або за день немає нарахувань
            </div>
          ) : (
            <div className="overflow-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="bg-gray-50 text-xs text-gray-500">
                  <tr>
                    <th className="px-4 py-3 text-left">Працівник</th>
                    <th className="px-2 py-3 text-right">Послуг</th>
                    <th className="px-2 py-3 text-right">Виручка</th>
                    <th className="px-2 py-3 text-right">Відсоток</th>
                    <th className="px-2 py-3 text-right">Нараховано</th>
                    <th className="px-2 py-3 text-right">Виплачено</th>
                    <th className="px-4 py-3 text-right">До виплати</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {tireWorkers.map((worker) => (
                    <tr key={worker.employee_id}>
                      <td data-label="Працівник" className="px-4 py-3 font-semibold text-gray-900">{worker.employee_name}</td>
                      <td data-label="Послуг" className="px-2 py-3 text-right">{worker.services_qty}</td>
                      <td data-label="Виручка" className="px-2 py-3 text-right">{formatMoney(worker.service_revenue)}</td>
                      <td data-label="Відсоток" className="px-2 py-3 text-right">{formatMoney(worker.commission_earned)}</td>
                      <td data-label="Нараховано" className="px-2 py-3 text-right">{formatMoney(worker.earned)}</td>
                      <td data-label="Виплачено" className="px-2 py-3 text-right">{formatMoney(worker.paid)}</td>
                      <td data-label="До виплати" className="px-4 py-3 text-right font-bold text-cyan-700">{formatMoney(worker.due)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {/* Bottom row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">

        {/* 09.12.2026: число — ходовий товар (продавався за 90 днів, лишилось ≤ 1 шт), а не «нижче мінімуму». Для власника те саме
            вже є плиткою «Закінчуються» в зведенні на ранок — другу картку не показуємо. */}
        {lowStock > 0 && !(canSeeProfit && desktopBridge()) && (
          <Card className="border-orange-200 bg-orange-50 flex items-start gap-3">
            <AlertTriangle size={20} className="text-orange-500 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-orange-800 text-sm">{lowStock} ходових товар{lowStock > 1 ? 'ів' : ''} закінчуються</p>
              <p className="text-orange-600 text-xs mt-0.5">Продавались за 90 днів, лишилось 1 шт або менше</p>
              <Button variant="ghost" size="sm" className="text-orange-700 hover:bg-orange-100 mt-2 px-0"
                onClick={() => navigate('/analytics/control?tab=running')}>Переглянути →</Button>
            </div>
          </Card>
        )}

        {overdueCount > 0 && (
          <Card className="border-red-200 bg-red-50 flex items-start gap-3">
            <ClipboardList size={20} className="text-red-500 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-red-800 text-sm">{overdueCount} прострочен{overdueCount > 1 ? 'их' : 'е'} замовлен{overdueCount > 1 ? 'ь' : 'ня'}</p>
              <p className="text-red-600 text-xs mt-0.5">Минув дедлайн видачі</p>
              <Button variant="ghost" size="sm" className="text-red-700 hover:bg-red-100 mt-2 px-0"
                onClick={() => navigate('/needs-action')}>Переглянути →</Button>
            </div>
          </Card>
        )}

        {debt.count > 0 && (
          <Card className="border-amber-200 bg-amber-50 flex items-start gap-3">
            <Receipt size={20} className="text-amber-500 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-amber-800 text-sm">Борги клієнтів: {formatMoney(debt.total)}</p>
              <p className="text-amber-600 text-xs mt-0.5">{debt.count} клієнт{debt.count > 1 ? 'ів' : ''} із заборгованістю</p>
              <Button variant="ghost" size="sm" className="text-amber-700 hover:bg-amber-100 mt-2 px-0"
                onClick={() => navigate('/customers?has_debt=true')}>Переглянути →</Button>
            </div>
          </Card>
        )}
      </div>

      </>}
    </Layout>
  )
}
