import { useEffect, useState } from 'react'
import { desktopBridge } from '@/lib/desktopBridge'
import type { CustomerOrder } from './orderApi'

export function OrderLanBadge({ order }: { order: { lan_sync?: CustomerOrder['lan_sync'] } }) {
  if (!order.lan_sync) return null
  const text = order.lan_sync.state === 'blocked' ? 'Потрібна перевірка' : order.lan_sync.state === 'cached' ? 'Збережена копія' : 'Очікує передавання'
  return <span title={order.lan_sync.message} className={`inline-block rounded px-2 py-1 text-xs font-semibold ${order.lan_sync.state === 'blocked' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>{text}</span>
}

type Conflict = { id: string; name: string; phone: string; message: string; editable: boolean; orders: number }
function CustomerConflict({ row, connected, refresh }: { row: Conflict; connected: boolean; refresh: () => Promise<void> }) {
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function act(action: 'correct' | 'discard' | 'link' | 'retry') {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const bridge = desktopBridge()
      if (!bridge?.orders?.resolveCustomer) throw new Error('Оновіть програму на цьому ПК')
      let targetId: string | undefined
      if (action === 'link') {
        const key = (s: string) => s.replace(/\D/g, '').replace(/^0(\d{9})$/, '380$1')
        const cards = await bridge.pos.searchCustomers?.({ search: key(row.phone).slice(-10), limit: 50 })
        const matches = cards?.filter(c => c.id !== row.id && key(c.phone ?? '') === key(row.phone)) ?? []
        if (matches.length !== 1) throw new Error('Перевірте картку з цим телефоном на головному ПК')
        const card = matches[0]
        if (!window.confirm('Прив’язати замовлення до «' + (card.full_name || 'Без імені') + '» (' + card.phone + ')? Дані локальної картки й авто не буде перенесено до наявної картки.')) return
        targetId = card.id
      }
      if (action === 'discard' && !window.confirm('Скасувати створення локальної картки «' + row.name + '»?')) return
      await bridge.orders.resolveCustomer({ id: row.id, action, targetId, phone: phone.trim() })
      await refresh()
    } catch (e) { setError(e instanceof Error ? e.message : 'Перевірте зв’язок із касою') }
    finally { setBusy(false) }
  }
  return <details className="mt-2 rounded border border-amber-300 bg-white p-2">
    <summary className="cursor-pointer font-semibold">Перевірити клієнта · {row.name} · {row.phone} · замовлень {row.orders}</summary>
    <p className="my-2">{row.message}</p>
    <div className="flex flex-wrap items-center gap-2 [&_button]:rounded [&_button]:border [&_button]:px-3 [&_button]:py-2 [&_button:disabled]:opacity-50">
      {row.editable && <>
        <input type="tel" placeholder="Правильний телефон" aria-label="Правильний телефон" className="rounded border p-2" value={phone} onChange={e => setPhone(e.target.value)} />
        <button type="button" disabled={busy || phone.replace(/\D/g, '').length < 7} onClick={() => void act('correct')}>Виправити телефон</button>
        <button type="button" disabled={busy || !connected} onClick={() => void act('link')}>Звірити з наявною карткою</button>
        {!row.orders && <button type="button" disabled={busy} onClick={() => void act('discard')}>Скасувати створення</button>}
      </>}
      <button type="button" disabled={busy || !connected} onClick={() => void act('retry')}>Повторити після перевірки</button>
    </div>
    {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
  </details>
}

export function OrderLanNotice() {
  const [status, setStatus] = useState<{ client: boolean; connected: boolean; pending: number; blocked: number; pending_customers?: number; customer_error?: string; customer_conflicts?: Conflict[]; copy_at?: string | null; catalog_at?: string | null } | null>(null)
  useEffect(() => {
    const read = desktopBridge()?.orders?.offlineStatus
    if (!read) return
    let active = true, timer: ReturnType<typeof setTimeout> | undefined, previous = -1, wasConnected: boolean | undefined
    const poll = async () => {
      try {
        const next = await read()
        if (!active) return
        setStatus(next)
        if ((previous >= 0 && next.pending < previous) || (wasConnected === false && next.connected)) window.dispatchEvent(new Event('forsage:lan-orders-changed'))
        previous = next.pending
        wasConnected = next.connected
        if (!next.client) return
      } catch { if (!active) return }
      timer = setTimeout(() => { void poll() }, 15_000)
    }
    void poll()
    return () => { active = false; if (timer) clearTimeout(timer) }
  }, [])
  if (!status?.client || (status.connected && !status.pending)) return null
  return <div role="status" className="mx-3 my-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
    <p className="font-semibold">{status.connected ? 'Передавання замовлень на головний ПК' : 'Немає зв’язку з головним ПК — замовлення можна зберігати тут'}</p>
    <p>Оплата, видача, прихід, списання та ревізія — лише за наявності зв’язку. Офлайн-замовлення не змінюють залишки й резерви.</p>
    {!status.connected && <p>Замовлення й клієнти — {status.copy_at ? new Date(status.copy_at).toLocaleString('uk-UA') : 'повної копії ще немає'}. Товари — {status.catalog_at ? new Date(status.catalog_at).toLocaleString('uk-UA') : 'копія ще не готова'}.</p>}
    {status.pending > 0 && <p>Очікують підтвердження · клієнти {status.pending_customers ?? 0} · замовлення {status.pending - (status.pending_customers ?? 0)}.
      {status.blocked > 0 ? ' Потребують перевірки — ' + status.blocked + '.' : ' Передавання повториться автоматично.'}</p>}
    {status.customer_error && !status.customer_conflicts?.length && <p role="alert">{status.customer_error}</p>}
    {status.customer_conflicts?.map(row => <CustomerConflict key={row.id} row={row} connected={status.connected} refresh={async () => {
      const next = await desktopBridge()?.orders?.offlineStatus?.()
      if (next) setStatus(next)
      window.dispatchEvent(new Event('forsage:lan-orders-changed'))
    }} />)}
    {!status.connected && <p className="mt-1 text-xs">Менеджер може створити клієнта без штрихкоду. Картка надійде на головний ПК перед замовленням.</p>}
  </div>
}
