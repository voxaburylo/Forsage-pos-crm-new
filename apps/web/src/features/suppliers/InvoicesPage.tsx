import { useState, useEffect, useCallback } from 'react'
import { useLatestRequest } from '@/hooks/useLatestRequest'
import { useSearchParams } from 'react-router-dom'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { INVOICE_LIST_STATE_KEY, readInvoiceListState, invoiceListQuery } from './invoiceListState'
import { Plus, FileText } from 'lucide-react'
import { supplierApi } from './supplierApi'
import type { SupplyInvoice, PaginatedInvoices } from '@/types/supplier'
import { Layout } from '@/components/Layout'
import { Button, Badge, Card, Table } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { formatMoney, formatDate } from '@/lib/utils'
import { PhoneInvoicesNote } from './PhoneInvoicesNote'

const STATUS_BADGE: Record<string, 'yellow' | 'green' | 'red'> = {
  draft: 'yellow', posted: 'green', cancelled: 'red',
}
const STATUS_LABEL: Record<string, string> = {
  draft: 'Чернетка', posted: 'Проведено', cancelled: 'Скасовано',
}

export default function InvoicesPage() {
  const { open } = useViewNavigation('/suppliers/invoices')
  const [result, setResult]     = useState<PaginatedInvoices | null>(null)
  const [initialQuery] = useState(() => {
    try { return sessionStorage.getItem(INVOICE_LIST_STATE_KEY) || '' } catch { return '' }
  })
  const [params, setParams] = useSearchParams()
  const state = readInvoiceListState(params.toString() || initialQuery)
  const { status, page, search } = state
  const [searchInput, setSearchInput] = useState(search)
  const [pageInput, setPageInput] = useState(String(page))
  const changeView = useCallback((next: Partial<typeof state>) => {
    setParams(invoiceListQuery({ ...state, ...next }), { replace: true })
  }, [page, status, search, setParams])
  useEffect(() => {
    const query = invoiceListQuery(state)
    try { sessionStorage.setItem(INVOICE_LIST_STATE_KEY, query) } catch { /* Storage may be disabled. */ }
    if (!params.toString()) setParams(query, { replace: true })
  }, [page, status, search, setParams])
  useEffect(() => { setSearchInput(search) }, [search])
  useEffect(() => { setPageInput(String(page)) }, [page])
  useEffect(() => {
    if (searchInput.trim() === search) return
    const timer = window.setTimeout(() => changeView({ search: searchInput.trim(), page: 1 }), 300)
    return () => window.clearTimeout(timer)
  }, [searchInput, search, changeView])
  const [loading, setLoading]   = useState(false)
  const [loadError, setLoadError] = useState(false)

  const requests = useLatestRequest([status, page, search])
  const load = useCallback(async () => {
    const isCurrent = requests.begin()
    setLoading(true)
    setLoadError(false)
    try {
      const data = await supplierApi.listInvoices({ status: status || undefined, search: search || undefined, page, per_page: 20 })
      if (!isCurrent()) return
      const lastPage = Math.max(1, data.pagination.total_pages)
      if (page > lastPage) { changeView({ page: lastPage }); return }
      setResult(data)
    } catch {
      if (isCurrent()) { setLoadError(true); toast.error('Помилка завантаження накладних') }
    } finally {
      if (isCurrent()) setLoading(false)
    }
  }, [status, page, search, changeView])

  useEffect(() => { load() }, [load])

  function openInvoice(inv: SupplyInvoice, edit = false) {
    if (inv.id.startsWith('local-draft:')) {
      const key = decodeURIComponent(inv.id.slice('local-draft:'.length))
      open('/suppliers/invoices/new?resume=' + encodeURIComponent(key))
      return
    }
    open('/suppliers/invoices/' + inv.id + (edit && inv.status === 'draft' ? '/edit' : ''))
  }
  const columns = [
    {
      key: 'num', header: '№',
      render: (inv: SupplyInvoice) => (
        <button aria-label={inv.invoice_number || formatDate(inv.created_at) + ', ' + formatMoney(inv.total)} onClick={() => openInvoice(inv)} className="min-h-11 w-full text-left text-sm hover:text-yellow-600 md:min-h-0">
          {/* Телефон (24.12.2026): дата, постачальник, номер і стан — в одному стовпці, сума з боргом — поруч, без прокрутки вбік. */}
          <span className="block font-semibold md:hidden">{formatDate(inv.created_at)}</span>
          <span className="block [overflow-wrap:anywhere] md:hidden">{inv.supplier?.name ?? 'Постачальника не вказано'}</span>
          {inv.invoice_number ? <span className="font-mono [overflow-wrap:anywhere]">{inv.invoice_number}</span> : <span className="hidden text-gray-400 md:inline">Без №</span>}
          {inv.status !== 'posted' && <span className="mt-1 block md:hidden"><Badge color={STATUS_BADGE[inv.status] ?? 'gray'}>{STATUS_LABEL[inv.status] ?? inv.status}</Badge></span>}
        </button>
      ),
    },
    {
      key: 'supplier', header: 'Постачальник', className: 'hidden md:table-cell',
      render: (inv: SupplyInvoice) => (
        <span className="text-sm">{inv.supplier?.name ?? '—'}</span>
      ),
    },
    {
      key: 'status', header: 'Статус', className: 'hidden md:table-cell w-24',
      render: (inv: SupplyInvoice) => (
        <Badge color={STATUS_BADGE[inv.status] ?? 'gray'}>{STATUS_LABEL[inv.status] ?? inv.status}</Badge>
      ),
    },
    {
      key: 'total', header: 'Сума', className: 'w-32 text-right',
      render: (inv: SupplyInvoice) => {
        const debt = inv.status === 'posted' ? inv.total - (inv.paid_amount ?? 0) : 0
        return <span className="text-sm tabular-nums whitespace-nowrap">{formatMoney(inv.total)}
          {debt > 0 && <span className="block text-xs font-semibold text-red-700">Борг {formatMoney(debt)}</span>}</span>
      },
    },
    {
      key: 'date', header: 'Дата', className: 'hidden md:table-cell w-32 text-sm text-gray-500',
      render: (inv: SupplyInvoice) => formatDate(inv.created_at),
    },
    {
      key: 'actions', header: '', className: 'hidden md:table-cell w-16 text-right',
      render: (inv: SupplyInvoice) => (
        <button onClick={() => openInvoice(inv, true)} title={inv.status === 'draft' ? 'Редагувати чернетку' : 'Переглянути накладну'}
          className="text-xs text-gray-400 hover:text-gray-600 px-2 py-1">{inv.status === 'draft' ? '✎' : 'Перегляд'}</button>
      ),
    },
  ]

  const total = result?.pagination?.total ?? 0
  const pages = Math.max(1, result?.pagination?.total_pages ?? 1)
  function goToPage() {
    const value = Number(pageInput)
    if (!Number.isInteger(value) || value < 1 || value > pages) {
      toast.error(`Введіть номер сторінки від 1 до ${pages}`)
      return
    }
    changeView({ page: value })
  }

  return (
    <Layout
      // 17.12.2026 (слово власника «5. Робимо»): назва як у меню — «Поступлення товарів»; кнопка — «Нова накладна».
      title={`Поступлення товарів${total ? ` (${total})` : ''}`}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button icon={<Plus size={16} />} onClick={() => open('/suppliers/invoices/new?fresh=' + Date.now())}>
            Нова накладна
          </Button>
        </div>
      }
    >
      <PhoneInvoicesNote onOpen={open} />
      <div className="mb-4">
        <input aria-label="Знайти накладні за товаром" type="search" value={searchInput} maxLength={200}
          onChange={event => setSearchInput(event.target.value)} placeholder="№ накладної, постачальник, товар або код"
          className="w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm" />
        <p className="mt-1 text-xs text-gray-500">Пошук за номером, постачальником, назвою товару, штрихкодом або артикулом на всіх сторінках.</p>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {['', 'draft', 'posted', 'cancelled'].map((s) => (
          <button key={s} onClick={() => changeView({ status: s, page: 1 })}
            className={`px-3 py-1.5 text-sm rounded-lg transition-colors ${
              status === s
                ? 'bg-yellow-400 text-white font-medium'
                : 'bg-white border border-gray-200 text-gray-600 hover:border-gray-300'
            }`}>
            {s === '' ? 'Всі' : STATUS_LABEL[s] ?? s}
          </button>
        ))}
      </div>

      <Card padding="none">
        {loadError && <div role="alert" className="p-4 text-red-600">Не вдалося завантажити накладні. <button type="button" onClick={load} className="underline">Повторити</button></div>}
        <Table
          columns={columns}
          data={loadError ? [] : result?.data ?? []}
          keyFn={(inv) => inv.id}
          loading={loading}
          empty={
            <div className="flex flex-col items-center gap-2 text-gray-400 py-4">
              <FileText size={40} className="opacity-30" />
              <p className="text-sm">Накладних не знайдено</p>
            </div>
          }
        />
        {pages > 1 && (
          <div className="border-t border-gray-100 px-4 py-3 flex flex-wrap gap-3 items-center justify-between text-sm text-gray-500">
            <span>{loading ? 'Завантаження…' : `Показано ${(page - 1) * 20 + 1}–${Math.min(page * 20, total)} з ${total}`}</span>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" aria-label="Попередня сторінка" onClick={() => changeView({ page: page - 1 })} disabled={loading || loadError || page === 1}
                className="px-3 py-1 border border-gray-200 rounded-lg disabled:opacity-40 hover:border-gray-300">←</button>
              <input aria-label="Номер сторінки" inputMode="numeric" value={pageInput}
                onChange={event => setPageInput(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (!loading && !loadError) goToPage() } }}
                className="w-16 px-2 py-1 border border-gray-200 rounded-lg text-center" />
              <span>з {pages}</span>
              <button type="button" onClick={goToPage} disabled={loading || loadError} className="px-2 py-1 border rounded-lg disabled:opacity-40">Перейти</button>
              <button type="button" aria-label="Наступна сторінка" onClick={() => changeView({ page: page + 1 })} disabled={loading || loadError || page >= pages}
                className="px-3 py-1 border border-gray-200 rounded-lg disabled:opacity-40 hover:border-gray-300">→</button>
            </div>
          </div>
        )}
      </Card>
    </Layout>
  )
}
