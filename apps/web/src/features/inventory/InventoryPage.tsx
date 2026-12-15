import { useState, useEffect, useRef } from 'react'
import { useLatestRequest } from '@/hooks/useLatestRequest'
import { businessDateKey } from '@/lib/businessDate'
import { useNavigate } from 'react-router-dom'
import { Plus, ClipboardList, Play, Trash2 } from 'lucide-react'
import { adminApi } from '@/features/admin/adminApi'
import { inventoryApi } from '@/features/inventory/inventoryApi'
import { useAuthStore } from '@/stores/authStore'
import { Layout } from '@/components/Layout'
import { Button, Card, Badge, Modal, Input } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import './inventory.css'
import { formatDate } from '@/lib/utils'

interface Session {
  id: string
  recount_count?: number
  name: string
  status: 'draft' | 'in_progress' | 'completed'
  created_by: string
  created_at: string
  completed_at: string | null
}

const STATUS_BADGE: Record<string, { color: 'yellow' | 'blue' | 'green'; label: string }> = {
  draft: { color: 'yellow', label: 'Чернетка' },
  in_progress: { color: 'blue', label: 'Активна' },
  completed: { color: 'green', label: 'Завершена' },
}

const INVENTORY_LIST_TIMEOUT_MS = 10_000
const INVENTORY_START_TIMEOUT_MS = 30_000

/**
 * Обрана дата ревізії + поточний час.
 *
 * Раніше сюди йшла гола дата, тобто опівніч, і всі ревізії одного дня мали
 * однаковий created_at — список не міг їх упорядкувати, тож щойно створена
 * ревізія опинялась десь усередині й здавалась зниклою.
 */
function dateWithCurrentTime(day: string): string {
  const now = new Date()
  const stamp = new Date(`${day}T00:00:00`)
  if (Number.isNaN(stamp.getTime())) return now.toISOString()
  stamp.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds())
  return stamp.toISOString()
}

export default function InventoryPage() {
  const navigate = useNavigate()
  const { session } = useAuthStore()
  const role = (session?.user?.app_metadata?.role as string) ?? 'cashier'
  const canManage = ['owner', 'admin', 'manager', 'cashier', 'storekeeper'].includes(role)
  const [sessions, setSessions] = useState<Session[]>([])
  const [users, setUsers] = useState<Array<{id: string; full_name: string; phone?: string}>>([])
  const [loading, setLoading] = useState(true)
  const [modalOpen, setModalOpen] = useState(false)
  const [customName, setCustomName] = useState<string | null>(null)
  const busy = useRef(false)
  const [startingId, setStartingId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState('')
  const [date, setDate] = useState(() => businessDateKey())
  const [managerId, setManagerId] = useState('')
  const [creating, setCreating] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)

  const myId = session?.user?.id
  const requests = useLatestRequest(page)
  async function load() {
    const isCurrent = requests.begin()
    setLoading(true)
    try {
      const sessRes = await inventoryApi.listSessions({ page, per_page: 20 }, { silent: true, timeoutMs: INVENTORY_LIST_TIMEOUT_MS })
      if (!isCurrent()) return
      setLoadError('')
      if (page > 1 && !sessRes.data.length && page > sessRes.pagination.total_pages) {
        setPage(Math.max(1, sessRes.pagination.total_pages))
        return
      }
      setSessions(sessRes.data)
      setTotal(sessRes.pagination.total)
      setTotalPages(sessRes.pagination.total_pages)
    } catch (error) {
      if (isCurrent()) setLoadError(error instanceof Error ? error.message : 'Не вдалося завантажити ревізії')
    }
    finally { if (isCurrent()) setLoading(false) }
  }

  useEffect(() => {
    void load()
    const refreshFromLocalPull = () => { void load() }
    window.addEventListener('forsage:desktop-sync-completed', refreshFromLocalPull)
    return () => window.removeEventListener('forsage:desktop-sync-completed', refreshFromLocalPull)
  }, [page])

  useEffect(() => {
    let live = true
    void adminApi.listUsers().then(result => { if (live) setUsers(result.data ?? []) }).catch(() => {})
    return () => { live = false }
  }, [myId])

  const manager = users.find(u => u.id === managerId)
  const name = customName ?? `Ревізія від ${date.split('-').reverse().join('.')}${manager ? ' (' + manager.full_name + ')' : ''}`
  function openCreate() {
    if (busy.current) return
    setCustomName(null)
    setDate(businessDateKey())
    setManagerId(myId ?? '')
    setModalOpen(true)
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (busy.current || !name.trim() || !managerId || !date) return
    busy.current = true
    setCreating(true)
    let createdId: string | undefined
    try {
      const { data } = await inventoryApi.createSession(
        { name: name.trim(), created_by: managerId, created_at: dateWithCurrentTime(date) },
        { silent: true, timeoutMs: INVENTORY_LIST_TIMEOUT_MS },
      )
      createdId = data.id
      await inventoryApi.startSession(data.id, { silent: true, timeoutMs: INVENTORY_START_TIMEOUT_MS })
      setModalOpen(false)
      navigate(`/inventory/${data.id}`)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Не вдалося розпочати ревізію'
      if (createdId) setModalOpen(false)
      toast.error(createdId ? `Ревізію створено. Перевірте її статус у списку і продовжте з неї. ${reason}` : reason)
      if (page !== 1) setPage(1)
      else await load()
    } finally { busy.current = false; setCreating(false) }
  }

  async function startSession(row: Session) {
    if (busy.current) return
    busy.current = true
    setStartingId(row.id)
    try {
      await inventoryApi.startSession(row.id, { silent: true, timeoutMs: INVENTORY_START_TIMEOUT_MS })
      navigate(`/inventory/${row.id}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося розпочати ревізію')
      await load()
    } finally { busy.current = false; setStartingId(null) }
  }

  async function deleteEmptySession(session: Session) {
    if (busy.current || !window.confirm(`Видалити порожню ревізію "${session.name}"?`)) return
    busy.current = true
    setDeletingId(session.id)
    try {
      await inventoryApi.deleteSession(session.id)
      if (sessions.length === 1 && page > 1) {
        setPage((current) => current - 1)
      } else {
        await load()
      }
      toast.success('Порожню ревізію видалено')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося видалити ревізію')
    } finally {
      busy.current = false
      setDeletingId(null)
    }
  }
  const blocked = creating || Boolean(startingId || deletingId)
  const firstShown = total === 0 ? 0 : (page - 1) * 20 + 1
  const lastShown = Math.min(page * 20, total)
  return (
    <Layout title="Ревізія залишків" actions={canManage ? <Button icon={<Plus size={16} />} disabled={blocked} onClick={openCreate}>Нова ревізія</Button> : undefined}>
      <div className="inv-log mx-auto max-w-5xl">
        <p className="mb-3 text-sm text-gray-600">Спочатку активні ревізії та чернетки. Якщо товару немає, вкажіть у полі «Факт» 0. Непораховані товари залишаться без змін.</p>
        {loadError && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{loadError}</p>}
        <Card padding="none" className="overflow-hidden">
          <div className="inv-log-line inv-log-head" aria-hidden="true">
            <span>Ревізія</span><span>Відповідальний</span><span>Статус</span><span />
          </div>
          {!sessions.length && !loadError && <p className="p-8 text-center text-sm text-gray-500">{loading ? 'Завантаження…' : 'Ревізій ще не було'}</p>}
          <ul aria-busy={loading} className="divide-y divide-gray-100">
            {sessions.map(row => {
              const owner = users.find(u => u.id === row.created_by)?.full_name || (row.created_by && row.created_by === myId ? 'Ви' : '—')
              const badge = STATUS_BADGE[row.status]
              const draft = row.status === 'draft'
              const done = row.status === 'completed'
              return <li key={row.id} className="inv-log-line" data-status={row.status}>
                <div className="inv-log-title">
                  {draft ? <strong>{row.name}</strong> : <button type="button" className="text-left font-semibold hover:underline" disabled={blocked} onClick={() => navigate(`/inventory/${row.id}`)}>{row.name}</button>}
                  <p className="mt-1 text-xs text-gray-500">{formatDate(row.created_at)}<span className="inv-log-by"> · {owner}</span></p>
                  {!!row.recount_count && <p className="text-sm font-semibold text-amber-800">Змінився залишок · перерахувати {row.recount_count} поз.</p>}
                </div>
                <span className="inv-log-manager text-gray-600">{owner}</span>
                <span className="inv-log-status"><Badge color={badge?.color ?? 'gray'}>{badge?.label ?? row.status}</Badge></span>
                <div className="inv-log-actions">
                  {!done && (!draft || canManage) &&
                    <Button size="sm" variant={draft ? 'outline' : 'primary'} loading={startingId === row.id} disabled={blocked}
                      icon={draft ? <Play size={14} /> : <ClipboardList size={14} />} onClick={() => draft ? void startSession(row) : navigate(`/inventory/${row.id}`)}>
                      {draft ? 'Почати' : 'Відкрити'}
                    </Button>}
                  {canManage && !done && <button type="button" disabled={blocked} title="Видалити порожню ревізію"
                    aria-label={`Видалити порожню ревізію ${row.name}`} onClick={() => deleteEmptySession(row)}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-gray-500 hover:bg-red-50 hover:text-red-700">
                    <Trash2 size={16} />
                  </button>}
                </div>
              </li>
            })}
          </ul>
          {totalPages > 1 && (
            <div className="border-t border-gray-100 px-4 py-3 flex items-center justify-between text-sm text-gray-500">
              <span>Показано {firstShown}–{lastShown} з {total}</span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page === 1}
                  className="px-3 py-1 border border-gray-200 rounded-lg disabled:opacity-40 hover:border-gray-300">←</button>
                <span className="px-3 py-1 bg-gray-100 rounded-lg font-medium">{page} / {totalPages}</span>
                <button type="button" onClick={() => setPage((current) => Math.min(totalPages, current + 1))} disabled={page === totalPages}
                  className="px-3 py-1 border border-gray-200 rounded-lg disabled:opacity-40 hover:border-gray-300">→</button>
              </div>
            </div>
          )}
        </Card>
      </div>

      <Modal open={modalOpen} onClose={() => { if (!busy.current) setModalOpen(false) }} title="Нова ревізія" size="sm">
        <form onSubmit={handleCreate} className="inv-create space-y-4">
          <fieldset disabled={creating} className="min-w-0 space-y-4">
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Можна перерахувати одну полицю або весь склад. Решта товарів збереже свій залишок.
          </div>
          <Input
            label="Дата ревізії *"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
          <div>
            <label htmlFor="inventory-manager" className="block text-sm font-medium text-gray-700 mb-1">Відповідальний менеджер *</label>
            <select
              id="inventory-manager"
              value={managerId}
              onChange={(e) => setManagerId(e.target.value)}
              className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              required
            >
              <option value="">Оберіть менеджера</option>
              {myId && !users.some(u => u.id === myId) && <option value={myId}>Ви · поточний працівник</option>}
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name}{u.phone ? ` (${u.phone})` : ''}
                </option>
              ))}
            </select>
          </div>
          <Input
            label="Назва ревізії *"
            value={name}
            onChange={(e) => setCustomName(e.target.value)}
            placeholder="Наприклад, склад · полиця А3"
            required
          />
          </fieldset>
          <div className="flex flex-wrap gap-3 pt-2">
            <Button type="submit" loading={creating} disabled={!name.trim() || !managerId} className="flex-1">Створити</Button>
            <Button type="button" variant="secondary" disabled={creating} onClick={() => setModalOpen(false)}>Скасувати</Button>
          </div>
        </form>
      </Modal>
    </Layout>
  )
}
