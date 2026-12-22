import { useEffect, useRef, useState } from 'react'
import { GitMerge } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { desktopBridge } from '@/lib/desktopBridge'
import { formatMoney } from '@/lib/utils'
import { mergeSummary, type MergeCandidate } from './customerMergeModel'

/**
 * Об'єднання дубліката клієнта з відкритою карткою (22.12.2026, слово власника «роби»).
 * Відкрита картка — основна: вона лишається. Дублікат шукають тут же; усе його (чеки, замовлення, авто, борг,
 * кошти, бонуси) переходить до основної. Робить каса (головний ПК); лише власник і адміністратор.
 */
export function CustomerMergeButton({ customer, disabled, onMerged }: {
  customer: { id: string; full_name?: string | null; phone?: string | null }; disabled?: boolean; onMerged: () => void
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState<MergeCandidate[]>([])
  const [picked, setPicked] = useState<MergeCandidate | null>(null)
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const generation = useRef(0)
  const pos = desktopBridge()?.pos
  useEffect(() => {
    if (!open) return
    const text = search.trim()
    const token = ++generation.current
    if (text.length < 2) { setRows([]); setLoading(false); return }
    setLoading(true); setError('')
    const timer = setTimeout(() => {
      void pos?.searchCustomers?.({ search: text, limit: 20 })
        .then(found => { if (token === generation.current) setRows((found as MergeCandidate[]).filter(row => row.id !== customer.id)) })
        .catch(e => { if (token === generation.current) setError(e instanceof Error ? e.message : 'Не вдалося знайти клієнтів') })
        .finally(() => { if (token === generation.current) setLoading(false) })
    }, 250)
    return () => clearTimeout(timer)
  }, [open, search, customer.id, pos])
  if (!pos?.mergeCustomers || !pos.searchCustomers) return null
  const close = () => { if (busy) return; setOpen(false); setPicked(null); setSearch(''); setRows([]); setError('') }
  const merge = async () => {
    if (!picked || busy) return
    setBusy(true); setError('')
    try {
      await pos.mergeCustomers!({ primary_id: customer.id, duplicate_id: picked.id })
      toast.success('Картки об’єднано')
      setBusy(false); setOpen(false); setPicked(null); setSearch(''); setRows([])
      onMerged()
    } catch (e) { setError(e instanceof Error ? e.message : 'Не вдалося об’єднати картки'); setBusy(false) }
  }
  const name = (row: { full_name?: string | null; phone?: string | null }) => row.full_name || row.phone || 'Без імені'
  return <>
    <Button variant="secondary" size="sm" disabled={disabled} icon={<GitMerge size={14}/>} onClick={() => setOpen(true)}>Об’єднати з дублікатом</Button>
    <Modal open={open} onClose={close} title="Об’єднати з дублікатом" size="md">
      {!picked ? <div className="space-y-3" data-customer-merge-search>
        <p className="text-sm text-slate-700">Знайдіть другу картку цього ж клієнта. Картка «{name(customer)}» лишиться, знайдена — приєднається до неї.</p>
        <input autoFocus aria-label="Пошук дубліката" value={search} onChange={e => setSearch(e.target.value)} placeholder="Ім’я або телефон"
          className="block w-full rounded border p-2 text-sm"/>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {loading && <p role="status" className="text-sm text-slate-600">Шукаю…</p>}
        {!loading && search.trim().length >= 2 && !rows.length && !error && <p className="text-sm text-slate-600">Іншої картки не знайдено</p>}
        <div className="max-h-72 divide-y overflow-y-auto">{rows.map(row => <button key={row.id} type="button"
          className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 px-1 py-2 text-left text-sm hover:bg-slate-50" onClick={() => setPicked(row)}>
          <span className="min-w-0 break-words font-medium">{name(row)}</span>
          <span className="text-slate-600">{row.phone ?? ''}{row.debt_balance ? ' · борг ' + formatMoney(row.debt_balance) : ''}</span>
        </button>)}</div>
      </div> : <div className="space-y-3" data-customer-merge-confirm>
        <p className="text-sm text-slate-800">Картку <b>«{name(picked)}»</b>{picked.phone ? ' (' + picked.phone + ')' : ''} буде приєднано до <b>«{name(customer)}»</b>.</p>
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">{mergeSummary(picked).map(line => <li key={line}>{line}</li>)}</ul>
        <p className="text-sm font-medium text-red-700">Картка «{name(picked)}» зникне зі списку. Роз’єднати потім не можна.</p>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex gap-3">
          <Button variant="primary" loading={busy} onClick={merge} className="flex-1">Об’єднати</Button>
          <Button variant="secondary" disabled={busy} onClick={() => { setPicked(null); setError('') }}>Назад</Button>
        </div>
      </div>}
    </Modal>
  </>
}
