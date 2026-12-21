import { useState, useEffect, useCallback } from 'react'
import { useLatestRequest } from '@/hooks/useLatestRequest'
import { Link, useNavigate } from 'react-router-dom'
import { Plus, Trash2 } from 'lucide-react'
import { writeoffApi } from './writeoffApi'
import type { Writeoff, PaginatedWriteoffs } from '@/types/writeoff'
import { PURPOSE_COLOR, PURPOSE_LABEL, WRITEOFF_PURPOSES, storedReasonOf, writeoffNoteText, writeoffPurposeOf, writeoffPurposesFor, type WriteoffPurpose } from './writeoffPurpose'
import { Layout } from '@/components/Layout'
import { Button, Badge, Card, Table } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { formatDate, formatMoney } from '@/lib/utils'

// 17.12.2026 (слово власника «1.А»): «Для потреб магазину» — тут же, причинами «На шиномонтаж», «На магазин», «Взяв працівник».
const REASONS: Array<{ value: WriteoffPurpose | ''; label: string }> = [
  { value: '', label: 'Всі' },
  ...WRITEOFF_PURPOSES.map(value => ({ value, label: PURPOSE_LABEL[value] })),
]
const DERIVED = new Set<WriteoffPurpose>(['tire', 'shop', 'staff', 'other'])

export default function WriteoffsPage() {
  const navigate = useNavigate()
  const [result, setResult]   = useState<PaginatedWriteoffs | null>(null)
  const [reason, setReason]   = useState<WriteoffPurpose | ''>('')
  const [page, setPage]       = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const userId = useAuthStore(s => s.session?.user?.id)
  // Підсумок «Хто скільки взяв» (/internal) відкривають ті самі ролі, що записують «Взяв працівник».
  const role = useAuthStore(s => String(s.session?.user?.app_metadata?.role ?? 'cashier'))
  const seesStaffTotals = writeoffPurposesFor(role).includes('staff')
  const requests = useLatestRequest([reason, page, userId])
  const load = useCallback(async () => {
    const isCurrent = requests.begin()
    setResult(null)
    setLoading(true)
    setLoadError('')
    try {
      if (reason && DERIVED.has(reason)) {
        // Нові причини в базі — «Інше» з позначкою: читаємо всі «Інше» (на касі ≤200 за раз) і відбираємо тут.
        const rows: Writeoff[] = []
        for (let next = 1; next <= 50; next++) {
          const part = await writeoffApi.list({ reason: storedReasonOf(reason), page: next, per_page: 200 })
          rows.push(...(part.data ?? []))
          if (next >= (part.pagination?.total_pages ?? 1)) break
        }
        if (!isCurrent()) return
        const picked = rows.filter(w => writeoffPurposeOf(w) === reason)
        const shown = picked.slice((page - 1) * 20, page * 20)
        setResult({ data: shown, pagination: { page, per_page: 20, total: picked.length, total_pages: Math.max(1, Math.ceil(picked.length / 20)) } } as PaginatedWriteoffs)
        return
      }
      const data = await writeoffApi.list({ reason: reason ? storedReasonOf(reason) : undefined, page, per_page: 20 })
      if (!isCurrent()) return
      setResult(data)
    } catch {
      if (isCurrent()) setLoadError('Не вдалося завантажити акти списання. Це не означає, що актів немає.')
    } finally {
      if (isCurrent()) setLoading(false)
    }
  }, [reason, page, requests, userId])

  useEffect(() => { load() }, [load])


  const total = result?.pagination?.total ?? 0
  const pages = result?.pagination?.total_pages ?? 1

  const columns = [
    {
      key: 'date', header: 'Дата',
      render: (w: Writeoff) => (
        <button onClick={() => navigate('/inventory/writeoffs/' + w.id)}
          className="text-left hover:text-yellow-600 text-sm font-medium">
          {formatDate(w.created_at)}
        </button>
      ),
    },
    {
      key: 'reason', header: 'Причина', className: 'w-36',
      render: (w: Writeoff) => (
        <Badge color={PURPOSE_COLOR[writeoffPurposeOf(w)]}>{PURPOSE_LABEL[writeoffPurposeOf(w)]}</Badge>
      ),
    },
    {
      key: 'items', header: 'Позицій', className: 'w-24 text-center',
      render: (w: Writeoff) => w.items?.length ?? 0,
    },
    {
      key: 'cost', header: 'Собівартість', className: 'w-36 text-right',
      render: (w: Writeoff) => (
        <span className="font-mono text-sm">
          {formatMoney((w.items ?? []).reduce((s, i) => s + i.cost_kopecks, 0))}
        </span>
      ),
    },
    {
      key: 'notes', header: 'Нотатки', className: 'hidden lg:table-cell text-sm text-gray-500',
      render: (w: Writeoff) => writeoffNoteText(w) || '—',
    },
  ]

  return (
    <Layout
      title={result ? 'Списання (' + total + ')' : 'Списання'}
      actions={
        <Button icon={<Plus size={16} />} onClick={() => navigate('/inventory/writeoffs/new')}>
          Новий акт
        </Button>
      }
    >
      <p className="mb-4 text-sm text-gray-500">
        Списуйте тут пошкоджений, прострочений або втрачений товар, а також товар на шиномонтаж, на магазин чи взятий працівником.{' '}
        {seesStaffTotals && <Link to="/internal" className="text-yellow-700 underline hover:text-yellow-900">Хто скільки взяв за місяць →</Link>}
      </p>
      <div className="mb-4 flex gap-2 flex-wrap">
        {REASONS.map((r) => (
          <button key={r.value} onClick={() => { setReason(r.value); setPage(1) }}
            className={
              'px-3 py-1.5 text-sm rounded-lg transition-colors ' +
              (reason === r.value
                ? 'bg-yellow-400 text-white font-medium'
                : 'bg-white border border-gray-200 text-gray-600 hover:border-gray-300')
            }>
            {r.label}
          </button>
        ))}
      </div>

      <Card padding="none">
        <Table
          columns={columns}
          data={result?.data ?? []}
          keyFn={(w) => w.id}
          loading={loading}
          empty={loadError ? <div role="alert" className="p-6 text-red-700">{loadError} <button type="button" className="underline" onClick={load}>Повторити</button></div> :
            <div className="flex flex-col items-center gap-2 text-gray-400 py-8">
              <Trash2 size={36} className="opacity-30" />
              <p className="text-sm">Актів списання немає</p>
            </div>
          }
        />
        {pages > 1 && (
          <div className="border-t border-gray-100 px-4 py-3 flex items-center justify-between text-sm text-gray-500">
            <span>Показано {(page - 1) * 20 + 1}–{Math.min(page * 20, total)} з {total}</span>
            <div className="flex gap-2">
              <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}
                className="px-3 py-1 border border-gray-200 rounded-lg disabled:opacity-40">←</button>
              <span className="px-3 py-1 bg-gray-100 rounded-lg font-medium">{page}/{pages}</span>
              <button onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page === pages}
                className="px-3 py-1 border border-gray-200 rounded-lg disabled:opacity-40">→</button>
            </div>
          </div>
        )}
      </Card>
    </Layout>
  )
}
