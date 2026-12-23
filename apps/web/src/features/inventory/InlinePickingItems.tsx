import { CopyValue } from '@/components/CopyValue'
import { useEffect, useState } from 'react'
import { Barcode, Check } from 'lucide-react'
import { productApi } from '@/features/products/productApi'
import type { EnrichedOrderItem as Item } from './pickingApi'
import { isPickLine } from './pickLine'
import { countLabel } from './pickingCount'
import { activePickItem, pickingOpen, pickingSummary } from './inlinePickingModel'
import { useInlinePicking, type InlinePickingProps } from './useInlinePicking'
import { SupplierArrivalToggle } from './SupplierArrivalToggle'
import { OrderProductLink, UnlinkedPackages } from '@/features/orders/OrderProductLink'

/** У старих картках замовлення є лише ID товару. Полиці дочитуємо один раз на картку,
 * кількома запитами одночасно, не затримуючи появу рядків та сканування. */
function useShelfBins(items: Item[]) {
  const ids = [...new Set(items.filter(item => isPickLine(item) && activePickItem(item) && !item.storage_bin && item.product_id)
    .map(item => item.product_id!))].sort().join(',')
  const [bins, setBins] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!ids) return
    let active = true
    const queue = ids.split(',')
    async function load() {
      while (active && queue.length) {
        const id = queue.shift()!
        try {
          const bin = (await productApi.get(id)).data?.storage_bin?.trim()
          if (active && bin) setBins(current => ({ ...current, [id]: bin }))
        } catch { /* Адреса не обов’язкова для збірки. */ }
      }
    }
    for (let index = 0; index < 3; index++) void load()
    return () => { active = false }
  }, [ids])
  return bins
}

function stateText(item: Item) {
  if (item.item_status === 'canceled') return 'Скасовано'
  if (item.item_status === 'returned') return 'Повернено'
  if (item.item_status === 'handed') return 'Видано'
  if (item.item_type === 'service') return 'Послуга'
  if (item.source_type === 'supplier') {
    if (item.item_status === 'arrived') return 'Приїхало'
    return item.item_status === 'ordered' || item.partial_received_qty ? 'Чекаємо' : 'Ще не замовлено'
  }
  return item.item_status === 'arrived' ? 'Зібрано' : 'З полиці'
}

export function InlinePickingItems(props: InlinePickingProps) {
  return <OrderPicking key={props.order.id} {...props} />
}

function OrderPicking(props: InlinePickingProps) {
  const { order, disabled } = props
  const { busy, counts, message, input, scan, toggle, saveCell } = useInlinePicking(props)
  const { picked, total, ready, hasStock, canStore } = pickingSummary(order)
  const splitReceipt = order.items.some(item => activePickItem(item) && (item.partial_received_qty ?? 0) > 0)
  const active = pickingOpen(order)
  const bins = useShelfBins(order.items)
  // On a PC the next scan should reach this order. Never open a phone keyboard on expansion.
  useEffect(() => {
    if (window.matchMedia('(pointer:fine)').matches &&
        (document.activeElement===document.body || document.activeElement?.matches('[data-order-work-toggle], [data-order-pick]'))) {
      input.current?.focus({preventScroll:true})
    }
  },[input])
  const [cell, setCell] = useState(order.pickup_cell ?? '')
  useEffect(() => { setCell(order.pickup_cell ?? '') }, [order.pickup_cell])
  const changed = Boolean(cell.trim()) && cell.trim() !== (order.pickup_cell ?? '').trim()
  const locked = disabled || busy || !active
  return <section data-inline-picking={order.id} aria-label="Позиції замовлення" className="min-w-0 bg-white text-sm text-slate-800">
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pb-2 pt-1">
      {props.issueHeading ?? <h3 className="text-base font-semibold text-slate-900">
        {total ? <>{splitReceipt ? 'Готових позицій' : 'Готово'} <span className={ready ? 'text-emerald-700' : 'text-slate-600'}>{picked} з {total}</span></> : 'Позиції'}
      </h3>}
      {active && hasStock && <label className="flex min-h-10 min-w-0 flex-[1_1_15rem] items-center gap-2 rounded-lg border border-slate-300 px-2.5 focus-within:border-amber-500 focus-within:ring-1 focus-within:ring-amber-400 sm:max-w-xs">
        <Barcode size={19} aria-hidden="true" className="shrink-0 text-slate-500" />
        <input ref={input} data-picking-scan data-scan-field aria-label="Сканування товару зі складу" placeholder="Штрихкод або артикул"
          disabled={disabled} autoComplete="off" autoCorrect="off" spellCheck={false}
          className="min-w-0 flex-1 bg-transparent py-2 text-base text-slate-900 outline-none sm:text-sm"
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !['Enter', 'Tab'].includes(event.key)) return
            const value = event.currentTarget.value.trim()
            if (event.key === 'Tab' && !value) return
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.value = ''
            scan(value)
          }} />
      </label>}
    </div>
    {message.text && !order.items.some(row => row.id === message.itemId) && <p data-picking-message role={message.error ? 'alert' : 'status'}
      className={'pb-2 font-medium [overflow-wrap:anywhere] ' + (message.error ? 'text-red-700' : 'text-emerald-700')}>{message.text}</p>}
    <UnlinkedPackages order={order} disabled={locked} onBusy={props.onBusy} onRefresh={props.onRefresh}/>
    <ul className="divide-y divide-slate-100 border-y border-slate-200">
      {order.items.map(item => {
        const stock = isPickLine(item)
        const clickable = active && activePickItem(item) && item.item_type !== 'service' && Boolean(item.product_id)
        const arrival = active && !item.partial_received_qty && item.source_type === 'supplier' && item.item_type !== 'service' && ['ordered', 'arrived'].includes(item.item_status)
        const done = item.item_status === 'arrived' && item.item_type !== 'service' && Boolean(item.product_id)
        const progress = countLabel(item, counts)
        const bin = stock && activePickItem(item) && (item.storage_bin || (item.product_id && bins[item.product_id]))
        const needed = activePickItem(item) && !item.product_id
        return <li key={item.id} data-picking-item={item.id} data-picked={done ? 'yes' : 'no'}
          className="flex min-w-0 items-center gap-1 py-1.5 sm:gap-3 sm:py-2">
          {stock && clickable && ['pending', 'arrived'].includes(item.item_status)
            ? <label className="flex h-11 w-10 shrink-0 cursor-pointer items-center justify-center">
              <input type="checkbox" data-picking-toggle={item.id} checked={done} disabled={locked}
                aria-label={(done ? 'Скасувати збірку · ' : 'Зібрано · ') + item.name + ' · ' + item.qty + ' шт.'}
                onChange={() => toggle(item, done ? 'pending' : 'arrived')}
                className="h-5 w-5 cursor-pointer accent-emerald-700 disabled:cursor-wait" />
            </label>
            : (hasStock || picked>0) && <span className="flex w-10 shrink-0 justify-center">{done && <Check aria-hidden="true" size={20} className="text-emerald-700" />}</span>}
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold text-slate-900">{item.name}</span>
              {!props.issueNotes?.[item.id] && <strong className="shrink-0 tabular-nums">{item.qty}{item.item_type !== 'service' ? ' шт.' : ''}</strong>}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-slate-600">
              {item.sku && <CopyValue value={item.sku} label="Артикул" className="-my-3 font-mono md:-my-2" />}
              {bin && <span data-picking-bin>Полиця {bin}</span>}
              {!!item.partial_received_qty && <span>Приїхало {item.partial_received_qty} з {item.qty} шт.</span>}
              {!item.partial_received_qty && <span className="ml-auto max-w-full">{arrival
                ? <SupplierArrivalToggle item={item} disabled={locked} onChange={status => toggle(item, status)} />
                : <span className={done ? 'font-medium text-emerald-700' : ''}>{stateText(item)}</span>}</span>}
              {needed && (active && item.source_type==='supplier' && item.item_type!=='service'
                ? <OrderProductLink order={order} item={item} disabled={locked} onBusy={props.onBusy} onRefresh={props.onRefresh}/>
                : <span className="font-medium text-amber-800">Без картки товару</span>)}
              {progress && <span data-picking-progress className="font-semibold text-blue-800">{progress}</span>}
            </div>
            {props.issueNotes?.[item.id] && <p data-picking-issue data-inline-issue-rest className="mt-0.5 font-medium text-blue-800">{props.issueNotes[item.id]}</p>}
            {props.issueLine?.(item)}
            {message.error && message.itemId === item.id &&
              <p data-picking-message role="alert" className="mt-1 font-medium text-red-700">{message.text}</p>}
          </div>
        </li>
      })}
    </ul>
    {canStore && <div className="flex flex-wrap items-center gap-2 pt-2.5">
      <label className="flex min-w-0 flex-wrap items-center gap-2 font-medium">
        Комірка видачі
        <input type="text" data-picking-cell value={cell} disabled={locked} maxLength={50} onChange={event => setCell(event.target.value)}
          autoComplete="off" placeholder="Необов’язково" aria-label="Комірка видачі"
          className="min-h-10 w-36 rounded-lg border border-slate-300 bg-white px-2.5 text-base font-normal outline-none focus:border-amber-500 sm:text-sm"
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            if (changed) saveCell(cell)
          }} />
      </label>
      {changed && <button type="button" data-picking-save-cell disabled={locked} onClick={() => saveCell(cell)}
        className="min-h-10 rounded-lg border border-slate-300 px-3 font-medium hover:bg-slate-50 disabled:opacity-60">Зберегти</button>}
    </div>}
  </section>
}
