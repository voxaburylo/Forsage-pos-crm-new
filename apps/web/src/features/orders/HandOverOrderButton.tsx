import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { toast } from '@/components/ui/Toast'
import { desktopBridge } from '@/lib/desktopBridge'
import { formatMoney } from '@/lib/utils'
import { orderDebtApproval, readOrderDebtTerms } from '@/features/pos/orderDebtApproval'
import { posOrderApi } from '@/features/pos/posOrderApi'
import { formatOrderNo } from './orderActions'
import { itemReadyToHandOver } from './orderReadiness'

type HandOverItem = { id: string; name: string; sku?: string | null; product_id?: string | null; qty: number; sell_price: number; core_deposit_amount?: number | null; item_status?: string | null; source_type?: string | null }
type HandOverOrder = {
  updated_at?: string
  id: string; status?: string | null; order_number?: number | null; kp_number?: string | null
  total_amount: number; discount_amount?: number | null; total_paid?: number | null; prepayment?: number | null; bonus_paid?: number | null
  customer_id?: string | null; customer?: { id: string; phone: string; full_name: string | null } | null
  items?: HandOverItem[]
}

/** Неоплачений залишок — та сама арифметика, що в касі: сума − знижка − більше з «оплачено» і «передоплата». */
export function handOverDue(order: HandOverOrder): number {
  const payable = Math.max(0, Number(order.total_amount || 0) - Number(order.discount_amount || 0))
  return Math.max(0, payable - Math.max(Number(order.total_paid || 0), Number(order.prepayment || 0)))
}

const lineTotal = (item: HandOverItem) => Math.round(Number(item.sell_price || 0) * Number(item.qty || 0))
  + Math.round(Number(item.core_deposit_amount || 0) * Number(item.qty || 0))
const isOpen = (item: HandOverItem) => !['canceled', 'handed', 'returned'].includes(String(item.item_status ?? ''))

/**
 * Що станеться з грошима при видачі вибраних позицій — та сама арифметика, що в касі (handOverItems):
 * внесене зараховується у видане; не вистачає — борг клієнта; лишається зайве — на рахунок клієнта.
 * Видаються не всі відкриті позиції — решта переходить у нове замовлення.
 */
export function handOverPlan(order: HandOverOrder, selectedIds: ReadonlySet<string>) {
  const open = (order.items ?? []).filter(isOpen)
  const chosen = open.filter(item => selectedIds.has(item.id))
  const whole = chosen.length === open.length
  const paid = Math.max(Number(order.total_paid || 0), Number(order.prepayment || 0))
  if (whole) {
    const due = handOverDue(order)
    return { whole, handed: Math.max(0, Number(order.total_amount || 0) - Number(order.discount_amount || 0)), paid, debt: due, toAccount: 0, restCount: 0 }
  }
  const handed = chosen.reduce((sum, item) => sum + lineTotal(item), 0)
  return { whole, handed, paid, debt: Math.max(0, handed - paid), toAccount: Math.max(0, paid - handed), restCount: open.length - chosen.length }
}

/**
 * 25.11.2026 (рішення власника): замовлення видає менеджер по замовленнях, а клієнт оплачує на касі.
 * Неоплачене при видачі одразу стає боргом клієнта (закривається на касі: «Розрахунки клієнта» → «Борг»).
 * Видати можуть і менеджер, і касир; кнопка — лише на касі та ПК менеджера (у вебі видачі немає).
 */
export function handOverConfirmText(input: { number: string; customer: string | null; remaining: number }): string {
  return input.remaining > 0
    ? `Видати замовлення ${input.number}${input.customer ? ' клієнту ' + input.customer : ''}?\n\n`
      + `Неоплачені ${formatMoney(input.remaining)} одразу стануть боргом клієнта. `
      + 'Погашення — у замовленні або на касі через «Розрахунки клієнта» → «Борг».'
    : `Видати замовлення ${input.number}${input.customer ? ' клієнту ' + input.customer : ''}? Замовлення оплачене повністю.`
}

export function canHandOverHere(): boolean {
  return Boolean(desktopBridge()?.orders?.handOver)
}

/**
 * 30.11.2026 (план замовлень, пакет А): видати можна прибуле І товар зі складу, який замовлення тримає бронню.
 * Раніше складський товар у цьому вікні був «ще не приїхало» з вимкненою галочкою, а в замовлення з одних складських
 * товарів кнопки «Видати клієнту» не було зовсім.
 */
export function readyToHandOverIds(order: HandOverOrder): string[] {
  const status = String(order.status ?? 'new')
  return (order.items ?? []).filter(item => isOpen(item) && itemReadyToHandOver(item, status)).map(item => item.id)
}

/**
 * Рядок, набраний вручну, без картки товару: каса такий не видає («Не привʼязано до картки товару») — картку дає прихід.
 * Перевірка на копії каси 30.11.2026: відмова приходила вже після натискання «Видати». Тепер це видно у вікні заздалегідь:
 * такий рядок за замовчуванням не відмічений (піде в нове замовлення), а якщо його відмітити — пояснення замість відмови.
 * Якщо поля product_id у даних немає зовсім (undefined) — не вгадуємо, вважаємо привʼязаним.
 */
export function hasNoProductCard(item: HandOverItem): boolean {
  return item.product_id === null || item.product_id === ''
}

/** Підпис стану позиції у вікні видачі. */
export function handOverItemState(item: HandOverItem, orderStatus: string): { ready: boolean; label: string } {
  if (item.item_status === 'arrived') return { ready: true, label: hasNoProductCard(item) ? 'приїхало · без картки товару' : item.source_type === 'warehouse' ? 'зібрано' : 'приїхало' }
  if (itemReadyToHandOver(item, orderStatus)) return { ready: true, label: 'на складі' }
  return { ready: false, label: item.item_status === 'ordered' ? 'їде від постачальника' : 'ще не замовлено' }
}

/** Показувати, коли є хоч одна готова до видачі відкрита позиція. */
export function hasArrivedOpenItems(order: HandOverOrder): boolean {
  return readyToHandOverIds(order).length > 0
}

/** Скільки клієнт буде винен разом. Не прочиталось — рядка немає; ліміт усе одно звіряє сама видача. */
function DebtAfter({ customerId, amount }: { customerId: string | null; amount: number }) {
  const [terms, setTerms] = useState<{ balance: number; limit: number | null } | null>(null)
  useEffect(() => {
    let active = true
    setTerms(null)
    if (customerId) readOrderDebtTerms(customerId).then(value => { if (active) setTerms(value) }, () => undefined)
    return () => { active = false }
  }, [customerId])
  if (!terms) return null
  const after = terms.balance + amount, over = Boolean(terms.limit && after > terms.limit)
  return <div className={'flex justify-between ' + (over ? 'font-semibold text-amber-800' : 'text-gray-700')} data-hand-over-debt-after>
    <span>Загальний борг стане{over ? ' · понад ліміт ' + formatMoney(terms.limit!) : ''}</span><span>{formatMoney(after)}</span></div>
}

export function HandOverOrderButton({ order, onDone, size, secondary: secondaryStyle }: { order: HandOverOrder; onDone: () => void; size?: 'sm'; secondary?: boolean }) {
  const secondary = secondaryStyle || handOverDue(order) > 0
  const inFlight = useRef(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const openItems = useMemo(() => (order.items ?? []).filter(isOpen), [order.items])
  const orderStatus = String(order.status ?? 'new')
  const arrivedIds = useMemo(() => openItems.filter(item => itemReadyToHandOver(item, orderStatus)).map(item => item.id), [openItems, orderStatus])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  if (!canHandOverHere() || !arrivedIds.length) return null
  const number = formatOrderNo(order)
  const customer = order.customer?.full_name || order.customer?.phone || null
  const hasCustomer = Boolean(order.customer_id || order.customer?.id)
  const plan = handOverPlan(order, selected)
  const noCard = openItems.filter(item => selected.has(item.id) && hasNoProductCard(item))
  const blocked = !selected.size
    ? 'Виберіть позиції, які клієнт забирає.'
    : noCard.length
      ? `«${noCard[0].name}» набрано вручну — у неї ще немає картки товару, каса її не видасть. Зніміть галочку (позиція перейде в нове замовлення) або спершу проведіть її приходом.`
    : !hasCustomer && (plan.debt > 0 || !plan.whole)
      ? 'Неоплачене або частину замовлення видають лише клієнту — виберіть клієнта в замовленні.'
      : !plan.whole && Number(order.discount_amount || 0) > 0
        ? 'Замовлення має знижку на все замовлення — його видають повністю.'
        : !plan.whole && Number(order.bonus_paid || 0) > 0
          ? 'Замовлення частково оплачене бонусами — його видають повністю. Частину може видати касир на екрані каси.'
          : null

  // За замовчуванням відмічено все готове, крім рядків без картки товару (їх каса не видасть).
  function start() { setError(''); setSelected(new Set(openItems.filter(item => arrivedIds.includes(item.id) && !hasNoProductCard(item)).map(item => item.id))); setOpen(true) }
  function toggle(id: string) {
    setError('')
    setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  }
  async function handOver() {
    if (inFlight.current || busy || blocked) return
    inFlight.current = true
    setError('')
    setBusy(true)
    try {
      const shelf = openItems.some(i => selected.has(i.id) && i.source_type === 'warehouse' && i.item_status === 'pending')
      const checkPick = shelf ? 'Взяли вибрані товари з полиці та звірили кількість?' : ''
      if (checkPick && !window.confirm(checkPick)) return
      // 23.12.2026: сума боргу вже видна у вікні — вдруге питаємо лише понад ліміт (це робить orderDebtApproval).
      const approval = await orderDebtApproval(order.customer_id || order.customer?.id || null, plan.debt)
      if (!approval) return
      const result = await posOrderApi.handOver(order.id, plan.whole ? undefined : [...selected], { ...approval, expected_updated_at:order.updated_at })
      const debt = Number(result?.data?.debt_amount ?? 0)
      const toAccount = Number(result?.data?.moved_to_account ?? 0)
      const rest = result?.data?.rest_order_number
      toast.success(['Видано.', debt > 0 ? `Борг клієнта +${formatMoney(debt)}.` : '',
        toAccount > 0 ? `На рахунок клієнта ${formatMoney(toAccount)}.` : '', rest ? `Решта — замовлення №${rest}.` : ''].filter(Boolean).join(' '))
      setOpen(false)
      onDone()
    } catch (error) {
      setError(error instanceof Error && error.message ? error.message : 'Не вдалося видати замовлення')
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <>
      <Button size={size} onClick={start} data-order-hand-over title="Видати товар клієнту; неоплачене стане боргом клієнта"
        {...(secondary ? { variant: 'secondary' as const } : {})}
        className="min-h-11 text-sm md:min-h-9 md:py-1.5">
        {arrivedIds.length < openItems.length ? 'Видати частину' : handOverDue(order) > 0 ? 'Видати в борг' : 'Видати товар'}
      </Button>
      <Modal open={open} onClose={() => { if (!busy) setOpen(false) }} title={`Видача замовлення ${number}${customer ? ' — ' + customer : ''}`} size="md">
        <div className="space-y-3 text-sm" data-hand-over-dialog>
          <p className="text-gray-600">Позначте, що клієнт забирає зараз. Те, що ще не приїхало, лишається в новому замовленні.</p>
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {openItems.map(item => {
              const state = handOverItemState(item, orderStatus)
              return (
                <label key={item.id} className={`flex items-center gap-3 px-3 py-2 ${state.ready ? 'cursor-pointer' : 'opacity-60'}`} data-hand-over-item={state.ready ? 'ready' : 'waiting'}>
                  <input type="checkbox" disabled={!state.ready || busy} checked={selected.has(item.id)} onChange={() => toggle(item.id)} className="h-4 w-4 shrink-0 accent-slate-800" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-medium text-gray-800">{item.name}</span>
                    <span className="break-words text-sm tabular-nums text-gray-600">{item.sku && !item.name.includes(item.sku) ? item.sku + ' · ' : ''}{item.qty} шт · {formatMoney(lineTotal(item))}</span>
                  </span>
                  <span className={`max-w-[40%] text-right text-sm ${state.ready ? 'text-slate-700' : 'text-amber-800'}`}>{state.label}{state.ready && item.source_type === 'warehouse' && item.item_status !== 'arrived' ? ' · перевірте збірку' : ''}</span>
                </label>
              )
            })}
          </div>
          <div className="space-y-1 rounded-lg bg-gray-50 px-3 py-2 tabular-nums [&_b]:text-base [&_b]:whitespace-nowrap [&>div]:gap-2" data-hand-over-plan>
            <div className="flex justify-between"><span>Видається на суму</span><b>{formatMoney(plan.handed)}</b></div>
            <div className="flex justify-between"><span>Внесено за замовлення</span><span>{formatMoney(plan.paid)}</span></div>
            {plan.debt > 0 && <div className="flex justify-between text-red-900"><span>Стане боргом клієнта</span><b>{formatMoney(plan.debt)}</b></div>}
            {plan.debt > 0 && <DebtAfter customerId={order.customer_id || order.customer?.id || null} amount={plan.debt} />}
            {plan.toAccount > 0 && <div className="flex justify-between text-emerald-700"><span>Зайве — на рахунок клієнта</span><b>{formatMoney(plan.toAccount)}</b></div>}
            {plan.restCount > 0 && <div className="text-gray-600">Ще {plan.restCount} поз. переходять у нове замовлення того ж клієнта.</div>}
            {plan.debt > 0 && <div className="text-xs text-gray-500">Погашення — у розрахунках клієнта або на касі у вкладці «Борг».</div>}
            {plan.toAccount > 0 && <div className="text-xs text-gray-500">Видати ці гроші готівкою — на касі: «Розрахунки клієнта» → «Зняти з рахунку».</div>}
          </div>
          {(blocked || error) && <p role="alert" className="text-sm text-red-700">{blocked || error}</p>}
          <div className="flex flex-wrap justify-end gap-2 [&>button]:min-h-11 md:[&>button]:min-h-9 md:[&>button]:py-1.5">
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>Скасувати</Button>
            <Button onClick={handOver} disabled={busy || Boolean(blocked)} data-hand-over-confirm
              className={plan.debt > 0 ? 'border border-gray-300 bg-white text-red-900 hover:bg-gray-50' : ''}>
              {busy ? 'Видача…' : plan.debt > 0 ? `Видати в борг · ${formatMoney(plan.debt)}` : 'Видати'}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  )
}
