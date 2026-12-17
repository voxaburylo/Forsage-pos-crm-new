import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import * as XLSX from 'xlsx'
import { FileSpreadsheet } from 'lucide-react'
import { Layout } from '@/components/Layout'
import { Button, Card } from '@/components/ui'
import { formatDate, formatMoney } from '@/lib/utils'
import { CollapsibleSection } from './CollapsibleSection'
import { ReportSourceNote } from './ReportSourceNote'
import {
  loadOrderAnalytics, ORDER_PERIODS, orderAnalyticsAvailable, orderAnalyticsSheets, orderPeriodRange, sourceLabel,
  STAGE_LABELS, STAGE_LINKS, type OrderAnalyticsReport, type OrderPeriod,
} from './orderAnalyticsModel'

/**
 * «Аналітика → Замовлення» (12.12.2026, слово власника «виконуй все по аналітиці»; план — пункти 3–9): підсумок за період,
 * де зараз замовлення, по днях, по постачальниках, менеджерах і джерелах. Кожен блок згортається, підсумок видно в
 * заголовку; Excel — усі таблиці окремими аркушами. Рахує головний ПК (orderAnalyticsModel.ts).
 */
export default function OrdersAnalyticsPage() {
  const [period, setPeriod] = useState<OrderPeriod>('month')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const range = useMemo(() => orderPeriodRange(period, custom), [period, custom])
  const [report, setReport] = useState<OrderAnalyticsReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const available = orderAnalyticsAvailable()

  useEffect(() => {
    if (!available) return
    let alive = true
    setLoading(true); setError(null)
    loadOrderAnalytics(range)
      .then(data => { if (alive) setReport(data) })
      .catch(reason => { if (alive) { setReport(null); setError(reason instanceof Error && /[а-яіїєґ]/i.test(reason.message) ? reason.message : 'Не вдалося побудувати звіт') } })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [available, range])

  const exportExcel = () => {
    if (!report) return
    const book = XLSX.utils.book_new()
    for (const sheet of orderAnalyticsSheets(report)) XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(sheet.rows), sheet.name)
    XLSX.writeFile(book, `zamovlennia_${range.from}_${range.to}.xlsx`)
  }

  return (
    <Layout title="Замовлення">
      <ReportSourceNote local server={false} />
      <div className="mb-4 flex flex-wrap items-center gap-2" data-order-analytics-periods>
        {ORDER_PERIODS.map(item => (
          <button key={item.id} type="button" onClick={() => setPeriod(item.id)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${period === item.id ? 'bg-yellow-400 text-gray-900' : 'bg-white text-gray-600 ring-1 ring-gray-200'}`}>
            {item.label}
          </button>
        ))}
        {period === 'custom' && <span className="flex items-center gap-1 text-sm">
          <input type="date" aria-label="З дати" value={custom.from} onChange={event => setCustom(value => ({ ...value, from: event.target.value }))} className="h-9 rounded-lg border border-gray-200 px-2" />
          <span className="text-gray-400">–</span>
          <input type="date" aria-label="По дату" value={custom.to} onChange={event => setCustom(value => ({ ...value, to: event.target.value }))} className="h-9 rounded-lg border border-gray-200 px-2" />
        </span>}
        <span className="text-sm text-gray-500">{formatDate(range.from)}{range.to !== range.from ? ' – ' + formatDate(range.to) : ''}</span>
        <Button variant="secondary" size="sm" className="ml-auto" icon={<FileSpreadsheet size={14} />} onClick={exportExcel} disabled={!report} data-order-analytics-excel>Excel</Button>
      </div>

      {!available && <Card className="text-sm text-gray-600">Звіт рахує головний ПК. Зараз звʼязку з ним немає — відкрийте звіт на касі або зачекайте, доки ПК буде на звʼязку.</Card>}
      {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
      {loading && !report && <p className="py-6 text-center text-sm text-gray-500" role="status">Рахуємо…</p>}
      {report && <Report report={report} />}
    </Layout>
  )
}

function Report({ report }: { report: OrderAnalyticsReport }) {
  const s = report.summary
  const average = s.created > 0 ? Math.round(s.created_sum / s.created) : 0
  const tiles: Array<{ label: string; value: string; note?: string }> = [
    { label: 'Нових замовлень', value: String(s.created), note: formatMoney(s.created_sum) },
    { label: 'Видано', value: String(s.handed), note: formatMoney(s.handed_sum) },
    ...(s.handed_profit === null ? [] : [{ label: 'Прибуток з виданого', value: formatMoney(s.handed_profit),
      note: s.profit_unknown_lines > 0 ? `без ${s.profit_unknown_lines} рядк. без закупки` : undefined }]),
    { label: 'Середнє замовлення', value: formatMoney(average) },
    { label: 'Скасовано', value: String(s.canceled), note: formatMoney(s.canceled_sum) },
    { label: 'Отримано передоплат', value: formatMoney(s.prepayments_sum), note: s.prepayments ? `${s.prepayments} оплат` : undefined },
  ]
  const totalNow = report.stages.filter(row => row.stage !== 'drafts').reduce((sum, row) => sum + row.orders, 0)
  return <>
    <CollapsibleSection id="orders-summary" title="Підсумок за період" summary={`нових ${s.created} · видано ${s.handed}`}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6" data-order-analytics-summary>
        {tiles.map(tile => (
          <div key={tile.label} className="rounded-xl border border-gray-100 bg-gray-50 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">{tile.label}</div>
            <div className="mt-1 text-xl font-bold text-gray-900">{tile.value}</div>
            {tile.note && <div className="text-xs text-gray-500">{tile.note}</div>}
          </div>
        ))}
      </div>
      {s.drafts > 0 && <p className="mt-2 text-xs text-gray-500">Ще нових чернеток за період: {s.drafts} на {formatMoney(s.drafts_sum)} — у підсумок не входять.</p>}
      <p className="mt-2 text-xs text-gray-400">Видано — за датою чека видачі. Скасовано — за датою останньої зміни замовлення: окремо дата скасування не зберігається.</p>
    </CollapsibleSection>

    <CollapsibleSection id="orders-stages" title="Де зараз замовлення" summary={`в роботі ${totalNow}`}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5" data-order-analytics-stages>
        {report.stages.map(row => (
          <Link key={row.stage} to={STAGE_LINKS[row.stage]} className="rounded-xl border border-gray-200 p-3 hover:border-yellow-400 hover:bg-yellow-50">
            <div className="text-xs font-semibold text-gray-500">{STAGE_LABELS[row.stage]}</div>
            <div className="mt-1 text-xl font-bold text-gray-900">{row.orders}</div>
            <div className="text-xs text-gray-500">{formatMoney(row.sum)}</div>
          </Link>
        ))}
      </div>
      <p className="mt-2 text-xs text-gray-400">Стан — зараз, незалежно від періоду. Клік відкриває ці замовлення.</p>
    </CollapsibleSection>

    <CollapsibleSection id="orders-days" title="По днях" summary={`${report.days.length} дн.`}>
      <SimpleTable empty="За період замовлень немає" head={['День', 'Нових', 'На суму', 'Видано', 'На суму']}
        rows={report.days.map(row => [formatDate(row.day), row.created, formatMoney(row.created_sum), row.handed, formatMoney(row.handed_sum)])} />
    </CollapsibleSection>

    <CollapsibleSection id="orders-suppliers" title="По постачальниках" summary={`${report.suppliers.length} постач.`}>
      <SimpleTable empty="Позицій під замовлення за період немає" head={['Постачальник', 'Позицій', 'Кількість', 'Закупка', 'Ще не приїхало', 'Везе, днів']}
        rows={report.suppliers.map(row => [row.supplier, row.lines, row.qty, formatMoney(row.buy_sum), row.waiting, deliveryDays(row)])} />
      <p className="mt-2 text-xs text-gray-400">Позиції під замовлення в нових замовленнях періоду, без скасованих. «Не вказано» — у рядку не вибрано постачальника. «Везе, днів» — у середньому від «замовлено» до «приїхало».</p>
    </CollapsibleSection>

    <CollapsibleSection id="orders-managers" title="По менеджерах" summary={`${report.managers.length} осіб`}>
      <SimpleTable empty="За період замовлень немає"
        head={['Менеджер', 'Замовлень', 'На суму', 'Видано', 'На суму', ...(s.handed_profit === null ? [] : ['Прибуток'])]}
        rows={report.managers.map(row => [row.manager, row.orders, formatMoney(row.sum), row.handed, formatMoney(row.handed_sum), ...(row.profit === null ? [] : [formatMoney(row.profit)])])} />
    </CollapsibleSection>

    <CollapsibleSection id="orders-sources" title="По джерелах" summary={report.sources.map(row => `${sourceLabel(row.source)} ${row.orders}`).join(', ')}>
      <SimpleTable empty="За період замовлень немає" head={['Звідки', 'Замовлень', 'На суму']}
        rows={report.sources.map(row => [sourceLabel(row.source), row.orders, formatMoney(row.sum)])} />
    </CollapsibleSection>
  </>
}

function SimpleTable({ head, rows, empty }: { head: string[]; rows: Array<Array<ReactNode>>; empty: string }) {
  if (!rows.length) return <p className="py-2 text-sm text-gray-500">{empty}</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] text-sm">
        <thead><tr className="border-b border-gray-100 text-left text-xs text-gray-500">
          {head.map((title, at) => <th key={title + at} className={'px-2 py-1.5 font-medium ' + (at ? 'text-right' : '')}>{title}</th>)}
        </tr></thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-b border-gray-50 last:border-0">
              {row.map((cell, at) => <td key={at} className={'px-2 py-1.5 ' + (at ? 'text-right tabular-nums' : 'text-gray-800')}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** «1,5 (40)» — середній строк доставки й скільки позицій виміряно; без даних — «—». */
function deliveryDays(row: { days?: number | null; timed?: number }): string {
  return row.days == null ? '—' : row.days.toLocaleString('uk-UA', { maximumFractionDigits: 1 }) + ' (' + (row.timed ?? 0) + ')'
}
