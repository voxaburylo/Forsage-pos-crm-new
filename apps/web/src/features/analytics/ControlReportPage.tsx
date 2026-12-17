import { OptionSelect } from '@/components/OptionSelect'
import { useAuthStore } from '@/stores/authStore'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { reportTabsInGroup } from './analyticsNav'
import { ReportSourceNote } from './ReportSourceNote'
import { TrendingDown, TrendingUp } from 'lucide-react'
import { Layout } from '@/components/Layout'
import { Card } from '@/components/ui'
import { controlReportIsLocal, loadControlReport } from './controlReportLocal'
import { formatDate, formatDateTime, formatMoney } from '@/lib/utils'
import {
  COMPARE_ROWS, changePct, defaultPeriod, lossTotal, orderCostTotal, staffRows, staleStockCost,
  type ControlLine, type ControlReport,
} from './controlReportModel'
import { visibleSku } from '@/features/products/visibleSku'
import { listCapNote, listCount } from './controlListCap'

type Tab = 'compare' | 'staff' | 'running' | 'below' | 'low' | 'stale'
const CONTROL_TABS: readonly Tab[] = ['compare', 'staff', 'running', 'below', 'low', 'stale']
const isControlTab = (value: string | null): value is Tab => CONTROL_TABS.includes(value as Tab)
/** Розділи, що залежать від вибраного періоду. */
const PERIOD_TABS: readonly Tab[] = ['compare', 'staff', 'below', 'low']

/** «Контроль» для власника: порівняння періодів, продажі нижче закупки, низька націнка, залежані товари. */
export default function ControlReportPage() {
  const local = controlReportIsLocal()
  const [period, setPeriod] = useState(defaultPeriod)
  const [marginPct, setMarginPct] = useState(10)
  const [staleDays, setStaleDays] = useState(90)
  const [report, setReport] = useState<ControlReport | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  // 21.11.2026: вкладку задає група аналітики (?tab=…); у звіті лишаються вкладки лише цієї групи.
  const [searchParams] = useSearchParams()
  const urlTab = searchParams.get('tab')
  const groupTabs = reportTabsInGroup('/analytics/control', urlTab)
  // 21.11.2026: доходи (порівняння періодів, виручка по працівниках) — лише власнику й адміну.
  const role = useAuthStore((state) => (state.session?.user?.app_metadata?.role as string | undefined) ?? '')
  const canSeeIncome = role === 'owner' || role === 'admin'
  const allowedTab = (value: Tab) => canSeeIncome || (value !== 'compare' && value !== 'staff')
  const [tab, setTab] = useState<Tab>(() => {
    const wanted = (isControlTab(urlTab) ? urlTab : groupTabs?.[0] as Tab | undefined) ?? 'compare'
    return allowedTab(wanted) ? wanted : 'running'
  })
  useEffect(() => { if (isControlTab(urlTab) && allowedTab(urlTab)) setTab(urlTab) }, [urlTab, canSeeIncome])

  useEffect(() => {
    if (!period.from || !period.to || period.from > period.to) return
    let cancelled = false
    setLoading(true); setError('')
    loadControlReport({ from: period.from, to: period.to, margin_pct: marginPct, stale_days: staleDays })
      .then(data => { if (!cancelled) setReport(data) })
      .catch((reason: unknown) => {
        if (cancelled) return
        setError(local
          ? 'Не вдалося побудувати звіт: ' + (reason instanceof Error ? reason.message : 'невідома помилка')
          : 'Не вдалося побудувати звіт. Перевірте інтернет і спробуйте ще раз.')
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [period.from, period.to, marginPct, staleDays, local])

  const allTabs: Array<{ id: Tab; label: string; count?: number; capped?: boolean }> = [
    { id: 'compare', label: 'Порівняння періодів' },
    { id: 'staff', label: 'По працівниках', count: report?.staff?.length },
    { id: 'running', label: 'Закінчуються (за продажами)', count: report?.running_out?.length, capped: true },
    { id: 'below', label: 'Нижче закупки', count: report?.below_cost.length },
    { id: 'low', label: `Націнка до ${marginPct}%`, count: report?.low_margin.length },
    { id: 'stale', label: 'Залежані товари', count: report?.stale.length, capped: true },
  ]
  const tabs = allTabs.filter(item => allowedTab(item.id)).filter(item => !groupTabs || groupTabs.includes(item.id) || !allowedTab(groupTabs[0] as Tab))

  return (
    <Layout title="Контроль">
      <ReportSourceNote local={local} server={!local} />
      {/* 09.12.2026 (власник: «лишнее убери, должно быть информативно и удобно»): у кожному розділі — лише його поля.
          Період потрібен порівнянню, працівникам і рядкам чеків; «Закінчуються» й «Залежані» рахуються від сьогодні. */}
      {canSeeIncome && tab === 'compare' && <p className="mb-3 text-sm"><Link to="/audit" className="font-medium text-blue-700 hover:text-blue-900">Журнал аудиту: хто й коли змінював дані →</Link></p>}
      {(PERIOD_TABS.includes(tab) || tab === 'stale') && <Card className="mb-3 flex flex-wrap items-end gap-3 text-sm">
        {PERIOD_TABS.includes(tab) && <>
          <label>З <input type="date" value={period.from} onChange={e => setPeriod(p => ({ ...p, from: e.target.value }))} className="ml-1 rounded-lg border border-gray-200 px-2 py-1.5" /></label>
          <label>По <input type="date" value={period.to} onChange={e => setPeriod(p => ({ ...p, to: e.target.value }))} className="ml-1 rounded-lg border border-gray-200 px-2 py-1.5" /></label>
        </>}
        {tab === 'low' && <label>Низька націнка до
          <select value={marginPct} onChange={e => setMarginPct(Number(e.target.value))} className="ml-1 rounded-lg border border-gray-200 px-2 py-1.5">
            {[5, 10, 15, 20, 30].map(v => <option key={v} value={v}>{v}%</option>)}
          </select>
        </label>}
        {tab === 'stale' && <label>Без продажів
          <select value={staleDays} onChange={e => setStaleDays(Number(e.target.value))} className="ml-1 rounded-lg border border-gray-200 px-2 py-1.5">
            {[30, 60, 90, 180, 365].map(v => <option key={v} value={v}>{v} днів</option>)}
          </select>
        </label>}
      </Card>}
      {loading && <p className="mb-2 text-xs text-gray-400">Оновлення…</p>}
      {/* 05.12.2026 (власник: «вибір — випадаючим меню»): на телефоні вкладки переносились у кілька рядків. Звіти групи
          там вибираються списком навігації аналітики (AnalyticsNav); свій список — лише коли групи немає. */}
      {tabs.length > 1 && !groupTabs && <div className="mb-3 sm:hidden">
        <OptionSelect value={tab} options={tabs} onChange={setTab} label="Який звіт показати" className="h-10 w-full text-sm" data-control-phone-tabs />
      </div>}
      {/* 17.12.2026: відкрито з групи аналітики — ті самі звіти вже рядком вище (AnalyticsNav); другий ряд лише без групи. */}
      {!groupTabs && <div className="mb-3 flex flex-wrap gap-2 max-sm:hidden">
        {tabs.map(t => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${tab === t.id ? 'bg-yellow-400 text-gray-900' : 'bg-white text-gray-600 ring-1 ring-gray-200'}`}>
            {t.label}{t.count !== undefined ? <span className="opacity-60"> {t.capped ? listCount(t.count) : t.count}</span> : null}
          </button>
        ))}
      </div>}
      {error && <Card className="text-sm text-red-600">{error}</Card>}
      {report && tab === 'compare' && <Compare report={report} />}
      {report && tab === 'below' && <Lines lines={report.below_cost} empty="Продажів нижче закупівельної ціни немає 👍"
        summary={`Втрата на цих рядках: ${formatMoney(-lossTotal(report.below_cost))}`} />}
      {report && tab === 'low' && <Lines lines={report.low_margin} empty="Продажів з низькою націнкою немає"
        summary={`Рядки з націнкою від 0 до ${report.margin_pct}% від ціни продажу`} />}
      {report && tab === 'stale' && <Stale report={report} />}
      {report && tab === 'staff' && <Staff report={report} />}
      {report && tab === 'running' && <RunningOut report={report} />}
      {(tab === 'below' || tab === 'low') && <p className="mt-3 text-xs text-gray-400">
        Закупка рядка — ціна закупки на момент продажу. Рядки, де закупка не була відома, не враховуються. Показано до 300 рядків.
      </p>}
    </Layout>
  )
}

function Compare({ report }: { report: ControlReport }) {
  return (
    <Card className="p-0">
      <div className="grid grid-cols-4 gap-2 border-b border-gray-100 px-4 py-2 text-xs text-gray-500">
        <span />
        <span className="text-right">{formatDate(report.period.from)} – {formatDate(report.period.to)}</span>
        <span className="text-right">{formatDate(report.previous_period.from)} – {formatDate(report.previous_period.to)}</span>
        <span className="text-right">Зміна</span>
      </div>
      {COMPARE_ROWS.map(row => {
        const current = report.current[row.key], previous = report.previous[row.key]
        const change = changePct(current, previous)
        const good = change === null || change === 0 ? null : (change > 0) === row.goodWhenUp
        return (
          <div key={row.key} className="grid grid-cols-4 gap-2 border-b border-gray-50 px-4 py-2.5 text-sm last:border-0">
            <span className="text-gray-700">{row.label}</span>
            <b className="text-right">{row.money ? formatMoney(current) : current}</b>
            <span className="text-right text-gray-500">{row.money ? formatMoney(previous) : previous}</span>
            <span className={`flex items-center justify-end gap-1 ${good === null ? 'text-gray-400' : good ? 'text-green-600' : 'text-red-600'}`}>
              {change === null ? '—' : <>{change > 0 ? <TrendingUp size={14} /> : <TrendingDown size={14} />}{change > 0 ? '+' : ''}{change}%</>}
            </span>
          </div>
        )
      })}
    </Card>
  )
}

function Lines({ lines, empty, summary }: { lines: ControlLine[]; empty: string; summary: string }) {
  if (!lines.length) return <Card className="text-sm text-gray-500">{empty}</Card>
  return (
    <Card className="p-0">
      <p className="border-b border-gray-100 px-4 py-2 text-xs text-gray-500">{summary}</p>
      {lines.map((line, index) => (
        <div key={line.sale_number + line.product_id + index} className="flex items-center justify-between gap-3 border-b border-gray-50 px-4 py-2 text-sm last:border-0">
          <div className="min-w-0">
            <Link to={`/products/${line.product_id}`} className="block truncate font-medium text-gray-800 hover:underline">{line.name}</Link>
            <p className="text-xs text-gray-500">{[visibleSku(line.sku), `чек ${line.sale_number}`, formatDateTime(line.completed_at), line.employee].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="shrink-0 text-right text-xs">
            <p>{line.qty} шт · продано {formatMoney(line.total)}</p>
            <p className="text-gray-500">закупка {formatMoney(line.cost)}</p>
            <p className={line.margin < 0 ? 'font-semibold text-red-600' : 'text-amber-600'}>
              {line.margin < 0 ? 'збиток ' : 'націнка '}{formatMoney(Math.abs(line.margin))}{line.margin_pct !== null ? ` (${line.margin_pct}%)` : ''}
            </p>
          </div>
        </div>
      ))}
    </Card>
  )
}

function Staff({ report }: { report: ControlReport }) {
  if (!report.staff) return <Card className="text-sm text-gray-500">Розділ з’явиться після оновлення програми.</Card>
  const rows = staffRows(report)
  if (!rows.length) return <Card className="text-sm text-gray-500">За період немає чеків</Card>
  return (
    <Card className="p-0">
      <p className="border-b border-gray-100 px-4 py-2 text-xs text-gray-500">
        Хто оформив чек (менеджер, інакше касир). Зміна — виручка проти {formatDate(report.previous_period.from)} – {formatDate(report.previous_period.to)}.
      </p>
      {rows.map(row => {
        const change = changePct(row.revenue, row.previous_revenue)
        return (
          <div key={row.employee_id ?? 'none'} className="flex items-center justify-between gap-3 border-b border-gray-50 px-4 py-2.5 text-sm last:border-0">
            <div className="min-w-0">
              <p className="truncate font-medium text-gray-800">{row.employee ?? 'Не вказано'}</p>
              <p className="text-xs text-gray-500">
                {row.receipts} чеків · середній {formatMoney(row.average_receipt)} · знижки {formatMoney(row.discounts)}
                {row.below_cost_lines ? <span className="text-red-600"> · нижче закупки: {row.below_cost_lines}</span> : null}
              </p>
            </div>
            <div className="shrink-0 text-right text-xs">
              <p className="text-sm font-semibold">{formatMoney(row.revenue)} <span className="font-normal text-gray-400">({row.share_pct}%)</span></p>
              <p className="text-gray-500">прибуток {formatMoney(row.profit)}</p>
              <p className={change === null ? 'text-gray-400' : change >= 0 ? 'text-green-600' : 'text-red-600'}>
                {change === null ? 'немає з чим порівняти' : `${change > 0 ? '+' : ''}${change}%`}
              </p>
            </div>
          </div>
        )
      })}
    </Card>
  )
}

function RunningOut({ report }: { report: ControlReport }) {
  if (!report.running_out) return <Card className="text-sm text-gray-500">Розділ з’явиться після оновлення програми.</Card>
  if (!report.running_out.length) return <Card className="text-sm text-gray-500">Нічого не закінчується 👍</Card>
  return (
    <Card className="p-0">
      <p className="border-b border-gray-100 px-4 py-2 text-xs text-gray-500">
        {listCapNote(report.running_out.length)}Продаються, але залишку вистачить менше ніж на {report.low_days ?? 14} днів за темпом останніх 30 днів, або залишок дійшов до мінімуму.
        Дозамовити на місяць — приблизно {formatMoney(orderCostTotal(report.running_out))} за закупкою.
      </p>
      {report.running_out.map(row => (
        <div key={row.id} className="flex items-center justify-between gap-3 border-b border-gray-50 px-4 py-2 text-sm last:border-0">
          <div className="min-w-0">
            <Link to={`/products/${row.id}`} className="block truncate font-medium text-gray-800 hover:underline">{row.name}</Link>
            <p className="text-xs text-gray-500">{[visibleSku(row.sku), row.storage_bin && `комірка ${row.storage_bin}`, `продано за 30 днів: ${row.sold_30d}`].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="shrink-0 text-right text-xs">
            <p>залишок {row.qty_on_hand} шт</p>
            <p className={row.days_left === 0 ? 'font-semibold text-red-600' : 'text-amber-600'}>
              {row.days_left === null ? 'на мінімумі' : row.days_left === 0 ? 'закінчився' : `≈ ${row.days_left} дн.`}
            </p>
            <p className="text-gray-500">дозамовити {row.order_qty} шт</p>
          </div>
        </div>
      ))}
    </Card>
  )
}

function Stale({ report }: { report: ControlReport }) {
  if (!report.stale.length) return <Card className="text-sm text-gray-500">Залежаних товарів немає</Card>
  return (
    <Card className="p-0">
      <p className="border-b border-gray-100 px-4 py-2 text-xs text-gray-500">
        {listCapNote(report.stale.length)}Є на складі, але не продавались {report.stale_days}+ днів. У них заморожено {formatMoney(staleStockCost(report.stale))} за закупкою.
      </p>
      {report.stale.map(row => (
        <div key={row.id} className="flex items-center justify-between gap-3 border-b border-gray-50 px-4 py-2 text-sm last:border-0">
          <div className="min-w-0">
            <Link to={`/products/${row.id}`} className="block truncate font-medium text-gray-800 hover:underline">{row.name}</Link>
            <p className="text-xs text-gray-500">{[visibleSku(row.sku), row.storage_bin && `комірка ${row.storage_bin}`, row.last_sale_at ? `остання продажа ${formatDate(row.last_sale_at)}` : 'жодної продажі'].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="shrink-0 text-right text-xs">
            <p>{row.qty_on_hand} шт</p>
            <p className="text-gray-500">{formatMoney(row.stock_cost)}</p>
          </div>
        </div>
      ))}
    </Card>
  )
}
