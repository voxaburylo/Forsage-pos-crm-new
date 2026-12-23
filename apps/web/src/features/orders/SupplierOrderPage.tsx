import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, Copy, FileSpreadsheet, FileText, PackageCheck, Printer, RefreshCw } from 'lucide-react'
import { Layout } from '@/components/Layout'
import { Button, Card } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { desktopBridge } from '@/lib/desktopBridge'
import { PrintService } from '@/lib/printService'
import { purchaseApi } from '@/features/autoPurchase/purchaseApi'
import type { RestockRow } from '@/features/autoPurchase/restockModel'
import { supplierApi } from '@/features/suppliers/supplierApi'
import {
  buildSupplierBuckets, letterFileName, letterHtml, letterSheetRows, letterText, NO_SUPPLIER_KEY, orderedItemIds, pickedQty, readQty, splitByClientOrders,
  type ClientLine, type SupplierBucket,
} from './supplierOrdersModel'

const show = (value: number) => Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)))

/**
 * «Замовити постачальникам» (план замовлень, пакет 7; слово власника 29.11.2026: «сортувати по постачальниках, щоб я знав,
 * у кого що замовляти, і щоб зручно було відправляти замовлення»). По кожному постачальнику — що замовили клієнти й що
 * закінчується; кількість виправляється; лист — скопіювати, Excel, PDF чи друк; позиції клієнтів — «Відмітити замовленим».
 * Дані й дії — на головному ПК (каса); тут нічого не замовляється саме.
 */
export default function SupplierOrderPage() {
  const [lines, setLines] = useState<ClientLine[] | null>(null)
  const [restock, setRestock] = useState<RestockRow[]>([])
  const [restockNote, setRestockNote] = useState('')
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([])
  const [overrides, setOverrides] = useState<Map<string, string>>(new Map())
  const [edits, setEdits] = useState<Map<string, number>>(new Map())
  /** Номер завантаження списку: із ним поля «Замовити» створюються заново й показують скинуту кількість. */
  const [round, setRound] = useState(0)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    const read = desktopBridge()?.orders?.supplierLines
    if (!read) { setError('Список доступний лише на касі або через головний ПК.'); return }
    setLoading(true); setError('')
    try {
      const [client, stock] = await Promise.allSettled([read(), purchaseApi.restockNeeds()])
      if (client.status === 'rejected') throw client.reason
      setLines(client.value as ClientLine[])
      // Стара каса ще не рахує, що закінчується, — показуємо замовлення клієнтів і кажемо чому.
      if (stock.status === 'fulfilled') { setRestock(stock.value.data as RestockRow[]); setRestockNote('') }
      else { setRestock([]); setRestockNote(stock.reason instanceof Error ? stock.reason.message : 'Не вдалося порахувати, що закінчується') }
      setEdits(new Map())
      // 11.12.2026 (перевірка вкладки замовлень): після «Оновити» введені кількості скидаються — поля мають показати
      // те саме, що піде в лист. Раніше в полі лишалось набране число, а в лист, Excel і друк ішла кількість за правилом.
      setRound(value => value + 1)
    } catch (reason) {
      setLines(null)
      setError(reason instanceof Error ? reason.message : 'Не вдалося завантажити список')
    } finally { setLoading(false) }
  }, [])
  useEffect(() => {
    void load()
    void supplierApi.list({ per_page: 500, is_active: 'true' }).then(result => setSuppliers(result.data.map(row => ({ id: row.id, name: row.name }))), () => undefined)
  }, [load])

  const names = useMemo(() => new Map(suppliers.map(row => [row.id, row.name])), [suppliers])
  const buckets = useMemo(() => buildSupplierBuckets(lines ?? [], restock, overrides, names), [lines, restock, overrides, names])
  const { clients, stockOnly } = useMemo(() => splitByClientOrders(buckets), [buckets])
  const [showStock, setShowStock] = useState(false)
  // 17.12.2026 (слово власника «3.а»): у «Постачальника не вказано» спершу лише позиції клієнтів; товари на склад
  // без постачальника (їх сотні — не приходили накладною) — під кнопкою в самій групі.
  const [showLooseStock, setShowLooseStock] = useState(false)
  const setQty = (key: string, text: string) => setEdits(current => new Map(current).set(key, readQty(text)))
  const chooseSupplier = (key: string, id: string) => {
    setOverrides(current => { const next = new Map(current); if (id) next.set(key, id); else next.delete(key); return next })
    // Товар переходить до списку вибраного постачальника — розкриваємо його, щоб було видно, куди він пішов.
    if (id) setOpen(current => new Set(current).add(id))
  }

  async function copy(bucket: SupplierBucket) {
    const text = letterText(bucket, edits)
    if (!text) { toast.error('У листі немає жодної позиції з кількістю'); return }
    try { await navigator.clipboard.writeText(text); toast.success('Скопійовано — вставте в месенджер чи лист постачальнику') } catch { toast.error('Не вдалося скопіювати') }
  }
  async function excel(bucket: SupplierBucket) {
    const rows = letterSheetRows(bucket, edits)
    if (!rows.length) { toast.error('У листі немає жодної позиції з кількістю'); return }
    try {
      const XLSX = await import('xlsx')
      const sheet = XLSX.utils.json_to_sheet(rows)
      sheet['!cols'] = [{ wch: 5 }, { wch: 22 }, { wch: 60 }, { wch: 11 }]
      const book = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(book, sheet, 'Замовлення')
      XLSX.writeFile(book, letterFileName(bucket.title, 'xlsx'))
      toast.success('Файл Excel збережено')
    } catch { toast.error('Не вдалося зберегти Excel') }
  }
  function print(bucket: SupplierBucket, pdf: boolean) {
    if (!letterSheetRows(bucket, edits).length) { toast.error('У листі немає жодної позиції з кількістю'); return }
    // 22.12.2026 (QA Є6): заблоковане спливаюче вікно більше не мовчить.
    try { PrintService.printHtml(letterHtml(bucket, edits), { mode: 'window', width: 800, height: 1000 }) }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Не вдалося відкрити вікно друку'); return }
    if (pdf) toast.success('У вікні друку виберіть принтер «Microsoft Print to PDF» або «Зберегти як PDF»')
  }
  async function markOrdered(bucket: SupplierBucket) {
    const mark = desktopBridge()?.orders?.bulkOrdered
    const ids = orderedItemIds(bucket, edits)
    if (!mark || busy || !ids.length) return
    if (!window.confirm(`Відмітити «замовлено» ${ids.length} поз. замовлень клієнтів (${bucket.title})?`)) return
    setBusy(bucket.key)
    try {
      const result = await mark(ids)
      toast.success(`Відмічено «замовлено»: ${result.updated}`)
      await load()
    } catch (reason) { toast.error(reason instanceof Error ? reason.message : 'Не вдалося відмітити') } finally { setBusy('') }
  }

  return (
    <Layout title="Замовити постачальникам">
      <div className="mx-auto max-w-5xl space-y-3 p-3 sm:p-4" data-supplier-orders>
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-sm text-gray-600">По кожному постачальнику — що замовили клієнти й що закінчується на складі. Виправте кількість (0 — не замовляти), надішліть лист постачальнику й відмітьте «замовлено».</p>
          <Button size="sm" variant="secondary" icon={<RefreshCw size={14} />} loading={loading} onClick={() => void load()}>Оновити</Button>
        </div>
        {error && <Card className="p-4"><p role="alert" className="text-sm text-red-700">{error}</p></Card>}
        {restockNote && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-restock-note>Що закінчується, не пораховано: {restockNote}</p>}
        {!lines && !error && <p role="status" className="text-sm text-gray-500">Завантаження…</p>}
        {lines && buckets.length === 0 && <Card className="p-4 text-sm text-gray-600">Замовляти нічого не треба: замовлення клієнтів замовлено, на складі все є з запасом.</Card>}
        {lines && buckets.length > 0 && clients.length === 0 && <Card className="p-4 text-sm text-gray-600">Замовлень клієнтів, які треба замовити, немає.</Card>}
        {[...clients, ...(showStock ? stockOnly : [])].map(bucket => {
          const expanded = open.has(bucket.key) || buckets.length === 1
          const clients = bucket.rows.filter(row => row.client_qty > 0).length
          const toOrder = bucket.rows.filter(row => pickedQty(row, edits) > 0).length
          const items = orderedItemIds(bucket, edits).length
          return (
            // Не Card: він не передає data-атрибути й додає внутрішній відступ навколо шапки групи.
            // 06.12.2026 (знімок власника: «кнопка “Ще” обрізана»): без overflow-hidden — інакше список під «Ще» різався
            // краєм згорнутої групи. Кути шапки заокруглюємо самі.
            <section key={bucket.key} className="rounded-xl border border-gray-100 bg-white shadow-sm" data-supplier-group={bucket.key}>
              <div className={`flex flex-wrap items-center gap-2 rounded-t-xl bg-gray-50 px-3 py-2.5 sm:px-4 ${expanded || bucket.key === NO_SUPPLIER_KEY ? 'border-b border-gray-100' : 'rounded-b-xl'}`}>
                <button type="button" className="flex min-h-11 min-w-0 flex-1 basis-full items-center gap-2 text-left sm:min-h-9 sm:basis-0" aria-expanded={expanded} onClick={() => setOpen(current => { const next = new Set(current); if (next.has(bucket.key)) next.delete(bucket.key); else next.add(bucket.key); return next })}>
                  <ChevronDown size={16} className={`shrink-0 text-gray-400 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block font-semibold text-gray-900">{bucket.title}</span>
                    <span className="block text-xs text-gray-500">до замовлення {toOrder} поз.{clients ? ` · для клієнтів ${clients}` : ''}{bucket.rows.length - clients ? ` · на склад ${bucket.rows.length - clients}` : ''}</span>
                  </span>
                </button>
                {bucket.key !== NO_SUPPLIER_KEY && (
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="secondary" icon={<Copy size={14} />} onClick={() => void copy(bucket)}>Скопіювати</Button>
                    {/* 05.12.2026 (пакет 170): Excel, PDF і друк — у «Ще», на виду одна кнопка листа. */}
                    <details className="relative" data-supplier-more>
                      <summary className="flex min-h-10 cursor-pointer list-none items-center rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium md:min-h-8">Ще</summary>
                      <div className="absolute left-0 z-30 mt-1 flex sm:left-auto sm:right-0 min-w-40 flex-col gap-1 rounded-xl border border-gray-200 bg-white p-2 shadow-lg">
                        <Button size="sm" variant="secondary" icon={<FileSpreadsheet size={14} />} onClick={() => void excel(bucket)}>Excel</Button>
                        <Button size="sm" variant="secondary" icon={<FileText size={14} />} onClick={() => print(bucket, true)}>PDF</Button>
                        <Button size="sm" variant="secondary" icon={<Printer size={14} />} onClick={() => print(bucket, false)}>Друк</Button>
                      </div>
                    </details>
                    {items > 0 && <Button size="sm" icon={<PackageCheck size={14} />} loading={busy === bucket.key} disabled={Boolean(busy)} onClick={() => void markOrdered(bucket)}>Замовлено ({items})</Button>}
                  </div>
                )}
              </div>
              {bucket.key === NO_SUPPLIER_KEY && <p className="border-b border-amber-100 bg-amber-50 px-3 py-2 text-xs text-amber-900 sm:px-4">Ці товари ще не приходили накладною, тож постачальник невідомий. Виберіть постачальника в рядку — товар перейде до його списку.</p>}
              {expanded && (
                <ul className="divide-y divide-gray-100 text-sm">
                  {bucket.rows.filter(row => bucket.key !== NO_SUPPLIER_KEY || showLooseStock || row.client_qty > 0 || !clients).map(row => (
                    <li key={row.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 sm:px-4" data-supplier-row={row.client_qty > 0 ? 'client' : 'stock'}>
                      <span className="min-w-0 flex-1 basis-60">
                        {row.sku && <span className="mr-2 font-mono text-gray-700">{row.sku}</span>}
                        <span className="text-gray-900">{row.name}</span>
                        <span className="mt-0.5 block text-xs text-gray-500">
                          {row.client_qty > 0 && <>клієнтам {show(row.client_qty)}{' '}</>}
                          {row.refs.map(ref => <Link key={ref.item_id} to={`/orders/${ref.order_id}`} className="mr-2 inline-flex items-center text-sm text-blue-700 hover:underline max-md:min-h-10">№ {ref.order_number}{ref.customer_name ? ' · ' + ref.customer_name : ''}</Link>)}
                          {row.stock_qty > 0 && <span className="mr-2">на склад {show(row.stock_qty)}{row.qty_on_hand !== null ? ` (залишок ${show(row.qty_on_hand)}, продано за 30 дн. ${show(row.sold_30 ?? 0)})` : ''}</span>}
                          {row.guessed && <span className="text-amber-700">постачальник — за останнім приходом</span>}
                        </span>
                      </span>
                      {bucket.key === NO_SUPPLIER_KEY || overrides.has(row.key)
                        ? <select aria-label={'Постачальник: ' + row.name} value={overrides.get(row.key) ?? ''} onChange={event => chooseSupplier(row.key, event.target.value)}
                            className="max-w-[12rem] rounded-lg border border-gray-200 px-2 py-1.5 text-sm max-md:min-h-11">
                            <option value="">Вибрати постачальника…</option>
                            {suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
                          </select>
                        : null}
                      <label className="flex items-center gap-1.5 text-xs text-gray-500">Замовити
                        <input inputMode="decimal" aria-label={'Замовити: ' + row.name} defaultValue={show(pickedQty(row, edits))} key={row.key + ':' + bucket.key + ':' + round}
                          onChange={event => setQty(row.key, event.target.value)}
                          onFocus={event => event.target.select()}
                          className="w-20 rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-900 max-md:min-h-11 focus:outline-none focus:ring-2 focus:ring-accent" />
                      </label>
                    </li>
                  ))}
                  {bucket.key === NO_SUPPLIER_KEY && clients > 0 && bucket.rows.length > clients && (
                    <li className="px-3 py-2 sm:px-4">
                      <button type="button" data-loose-stock-toggle onClick={() => setShowLooseStock(value => !value)}
                        className="text-sm text-yellow-700 underline hover:text-yellow-900">
                        {showLooseStock ? 'Сховати товари на склад' : `Показати ще ${bucket.rows.length - clients} товарів на склад без постачальника`}
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </section>
          )
        })}
        {stockOnly.length > 0 && (
          <button type="button" onClick={() => setShowStock(value => !value)} aria-expanded={showStock} data-supplier-stock-toggle
            className="flex w-full items-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-3 py-2.5 text-left text-sm text-gray-700 hover:bg-gray-50 sm:px-4">
            <ChevronDown size={16} className={`shrink-0 text-gray-400 transition-transform ${showStock ? 'rotate-180' : ''}`} aria-hidden="true" />
            {showStock ? 'Сховати поповнення складу' : `Поповнення складу — ${stockOnly.length} постач. (товар закінчується, клієнти не чекають)`}
          </button>
        )}
      </div>
    </Layout>
  )
}
