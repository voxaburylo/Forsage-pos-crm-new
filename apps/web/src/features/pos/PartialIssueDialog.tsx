import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { desktopBridge } from '@/lib/desktopBridge'
import { partialIssueRequest as issue, confirmPartialIssue } from './partialIssueApi'
import { formatMoney } from '@/lib/utils'
import { useOrderCashChange } from '@/features/orders/useOrderCashChange'
import { readOrderResult } from '@/features/orders/orderWriteResult'
import { settlementRevision } from '@/features/orders/settlementRevision'
import { parseCustomerMoney } from '@/features/customers/customerUi'
import { itemReadyToHandOver } from '@/features/orders/orderReadiness'
import { hasIssueProduct } from '@/features/orders/orderWorkflow'
import { receivedUnits, receiptLine } from '@/features/orders/receivedUnits'
import { requestDesktopSync } from '@/features/products/productApi'
import { useDialogEscape } from '@/hooks/useDialogEscape'
import { visibleSku } from '@/features/products/visibleSku'

type Line = {
  id:string; name:string; sku:string | null; product_id:string | null; source_type:string
  item_status:string; qty:number; sell_price:number; core_deposit_amount?:number; item_type?:string; partial_received_qty?:number
}
type Order = {
  id:string; order_number?:number | null; status:string; updated_at?:string
  customer:{ id:string; phone:string; full_name:string | null } | null; items:Line[]
}
const openLines = (order:Order) => (order.items || []).filter(i => !['canceled','handed','returned'].includes(i.item_status))
const divisible = (line:Line) => line.qty > 1 && Number.isInteger(line.qty)
export function canIssuePart(order:Order) {
  if (!desktopBridge()?.orders?.partialIssue || !order.customer?.id || !order.updated_at ||
      !['new','ordered','in_progress','arrived','called','no_answer','ready'].includes(order.status)) return false
  const items = openLines(order)
  return items.some(i => receivedUnits(i) || (hasIssueProduct(i) && itemReadyToHandOver(i, order.status) && (items.length > 1 || divisible(i))))
}
const methods = { transfer:'Переказ', cash:'Готівка', card:'Термінал', account:'З рахунку клієнта' }
type Method = keyof typeof methods
type Plan = Awaited<ReturnType<typeof issue>>['plan']
type Props = {
  order:Order; shiftId:string; close:()=>void; done:(message:string, rest?:{id:string;number:number})=>void
}
export function PartialIssueDialog({order,shiftId,close,done}:Props) {
  const items = useMemo(() => openLines(order),[order])
  const available = (i:Line) => !!receivedUnits(i) || (hasIssueProduct(i) && itemReadyToHandOver(i,order.status))
  const [quantities,setQuantities] = useState<Record<string,string>>(() =>
    Object.fromEntries(items.filter(i=>available(i) && !receivedUnits(i)).map(i => [i.id,String(i.qty)])))
  const [method,setMethod] = useState<Method>('transfer')
  const [credit,setCredit] = useState(false)
  const [received,setReceived] = useState('0')
  const [quote,setQuote] = useState<{key:string;plan?:Plan;error?:string}>()
  const [error,setError] = useState('')
  const [recheck,setRecheck] = useState(false)
  const [stale,setStale] = useState(false)
  const [saving,setSaving] = useState(false)
  const busy = useRef(false)
  const cancel = () => { if (!busy.current) close() }
  useDialogEscape(true,cancel,{disabled:saving})
  useEffect(() => {
    const block = (e:Event) => {
      if ((e as CustomEvent).detail?.stage === 'captured') e.preventDefault()
    }
    window.addEventListener('forsage:pos-scanner-stage',block,true)
    return () => window.removeEventListener('forsage:pos-scanner-stage',block,true)
  },[])
  const lines = useMemo(() => items.filter(i => quantities[i.id] !== undefined)
    .map(i => receiptLine(i,Number(quantities[i.id]))),[items,quantities])
  const request = useMemo(() => ({updated_at:order.updated_at,shift_id:shiftId,lines}),[order.updated_at,shiftId,lines])
  const key = JSON.stringify(request)
  const invalid = !shiftId ? 'Спочатку відкрийте касову зміну.'
    : !lines.length ? 'Виберіть, що забирає клієнт.'
    : items.some(i => quantities[i.id] !== undefined && !(Number(quantities[i.id]) > 0 && Number(quantities[i.id]) <= (receivedUnits(i)||i.qty)))
      ? 'Перевірте кількість вибраних товарів.'
      : items.every(i => Number(quantities[i.id]) === i.qty) ? 'Зніміть позначку або зменште кількість для часткової видачі.' : ''
  useEffect(() => {
    if (invalid) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      issue(order.id,{...request,action:'preview'}).then(({plan}) => {
        if (!cancelled) setQuote({key,plan})
      }).catch(e => { if (!cancelled) setQuote({key,error:e.message || 'Не вдалося перевірити замовлення.'}) })
    },120)
    return () => { cancelled = true; window.clearTimeout(timer) }
  },[key,request,order.id,invalid])
  const plan = !invalid && quote?.key === key ? quote.plan : undefined
  const amount = credit ? parseCustomerMoney(received) : plan?.due
  const debt = plan && amount != null ? plan.due - amount : 0
  const after = (plan?.currentDebt ?? 0) + debt
  const overLimit = !!(credit && plan?.debtLimit && after > plan.debtLimit)
  const valid = plan && (!credit || plan.debtLimit !== null) && amount != null && amount >= 0 && (!credit || debt > 0)
  const changeDue = useOrderCashChange(method === 'cash' && valid ? order.id + key : null, amount ?? 0)
  function change(id:string,value?:string) {
    const next = {...quantities}
    if (value === undefined) delete next[id]
    else next[id] = value
    setQuote(undefined)
    setQuantities(next)
    setError('')
    setCredit(false)
    setReceived('0')
  }
  async function submit() {
    if (!valid || !plan || amount == null || changeDue.blocked || busy.current || recheck || stale) return
    const shelf = items.some(i => quantities[i.id] !== undefined && i.source_type === 'warehouse' && i.item_status === 'pending')
    // 23.12.2026: сума боргу вже видна у вікні й на кнопці — вдруге питаємо лише понад ліміт.
    const confirmation = [shelf ? 'Взяли вибрані товари з полиці та звірили кількість?' : '',
      overLimit ? 'Видати в борг клієнту ' + (order.customer?.full_name || order.customer?.phone) + ' на ' + formatMoney(debt) + '?' : '',
      overLimit ? 'Загальний борг стане ' + formatMoney(after) + ' — перевищення ліміту ' + formatMoney(plan.debtLimit!) : ''].filter(Boolean).join('\n')
    if (confirmation && !window.confirm(confirmation)) return
    busy.current = true
    setSaving(true)
    setError('')
    const payload = { ...request,action:'issue',token:plan.token,amount,method,on_debt:debt > 0,confirm_limit:overLimit }
    const send = (repeat = false) => confirmPartialIssue(order.id,payload,repeat)
    try {
      const {receipt} = await send().catch(e => {
        if (String(e.message).includes('Такий самий платіж за це замовлення вже внесено щойно') && window.confirm(e.message)) return send(true)
        throw e
      })
      if (!receipt?.sale_id) throw Error('Перевірте попередню видачу на головній касі.')
      done('Видано на ' + formatMoney(plan.total) + (debt ? ' · у борг ' + formatMoney(debt) : '') +
        '. Залишок — замовлення №' + receipt.rest_order_number + ' на ' + formatMoney(plan.rest) +
        (plan.surplus ? '. На рахунок клієнта +' + formatMoney(plan.surplus) : ''),
        receipt.rest_order_id ? { id:receipt.rest_order_id, number:receipt.rest_order_number } : undefined)
      requestDesktopSync()
    } catch (e) {
      await checkResult(e instanceof Error ? e.message : 'Перевірте стан замовлення та оплати на касі.')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }
  async function checkResult(message='Видачу не підтверджено. Звірте дані перед повтором.') {
    const live=await readOrderResult(order)
    if (live?.issued) {
      setStale(true)
      requestDesktopSync()
      const rest=live.order.split_rest
      done(live.message,rest?.id && Number.isSafeInteger(rest.order_number)?{id:rest.id,number:rest.order_number}:undefined)
      return
    }
    setRecheck(!live)
    if (!live) {
      setError('Немає відповіді каси. Спочатку звірте попередню видачу.')
      return
    }
    if (live.order.updated_at!==order.updated_at && plan) {
      setStale(true)
      let reason=''
      try {
        const fresh=await issue(order.id,{...request,action:'preview',updated_at:live.order.updated_at})
        reason=settlementRevision({...order,total_amount:plan.total,total_paid:plan.paid},live.order,plan.due,fresh.plan.due)
      } catch { /* The selected lines may no longer be available. */ }
      setError((reason || 'Замовлення змінилося.')+' Заново відкрийте видачу та перевірте суму.')
    } else setError(message)
  }
  return createPortal(<div className="fixed inset-0 z-[180] flex items-center justify-center bg-black/80 p-2">
    <section role="dialog" aria-modal="true" aria-label="Часткова видача" data-partial-issue
      className="flex max-h-[96dvh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-gray-600 bg-[#191b20] text-white shadow-xl">
      <header className="shrink-0 border-b border-gray-700 px-4 py-3">
        <h2 className="text-lg font-bold">Часткова видача №{order.order_number}</h2>
        <div className="break-words text-sm text-gray-300">{order.customer?.full_name} · {order.customer?.phone}</div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">
        <fieldset disabled={saving || stale || recheck} className="min-w-0 divide-y divide-gray-700">
          {items.map(i => {
            const checked = quantities[i.id] !== undefined
            const count=receivedUnits(i)
            const label = count ? (checked?'Звірено ':'Звірте ')+count+' з '+i.qty+' шт.' :
              !itemReadyToHandOver(i,order.status) ? 'Ще не надійшло' : !hasIssueProduct(i) ? 'Немає картки товару'
              : i.item_status === 'pending' ? 'Взяти зі складу' : 'Надійшло'
            return <div key={i.id} className="flex items-center gap-2 py-3">
              <label className="flex min-w-0 flex-1 items-center gap-3">
                <input type="checkbox" checked={checked} disabled={!available(i)} aria-label={i.name}
                  className="size-5 shrink-0 accent-emerald-500" onChange={e=>change(i.id,e.target.checked ? String(count||i.qty) : undefined)}/>
                <span className="min-w-0 break-words">
                  <span className="block font-medium">{i.name}</span>
                  <span className="block text-sm text-gray-300">{[visibleSku(i.sku), `${i.qty} × ${formatMoney(i.sell_price)}`].filter(Boolean).join(' · ')}</span>
                  <span className={'block text-sm ' + (available(i) ? 'text-emerald-300':'text-amber-300')}>{label}</span>
                </span>
              </label>
              {checked && divisible(i) && <label className="shrink-0 text-sm">Видати
                <input type="number" min={1} max={count||i.qty} step={1} inputMode="numeric" aria-label={'Кількість ' + i.name}
                  value={quantities[i.id]} onChange={e=>change(i.id,e.target.value)}
                  className="mt-1 block w-20 rounded border border-gray-500 !bg-gray-900 px-2 py-2 text-base !text-white"/>
              </label>}
            </div>
          })}
        </fieldset>
        {!plan ? <p role="status" className="py-4 text-amber-200">{invalid || (quote?.key === key && quote.error) || 'Звіряємо суму з касою…'}</p>
          : <div className="space-y-2 border-t border-gray-600 py-3 text-sm">
            {plan.discount > 0 && <div>Знижка на вибране −{formatMoney(plan.discount)}</div>}
            {plan.deposit > 0 && <div>У тому числі застава {formatMoney(plan.deposit)}</div>}
            <div className="flex justify-between text-base font-semibold"><span>Видаємо</span>{formatMoney(plan.total)}</div>
            {plan.paid > 0 && <div className="text-base text-emerald-200">Вже внесено {formatMoney(plan.paid)}{plan.bonus > 0 && ' · бонусами ' + formatMoney(plan.bonus)}</div>}
            {plan.surplus > 0 && <div className="text-amber-300">На рахунок клієнта +{formatMoney(plan.surplus)}</div>}
            <div className="text-sky-200">У нове замовлення · {plan.restCount} поз. на {formatMoney(plan.rest)}</div>
            {plan.due > 0 && <fieldset disabled={saving || stale || recheck} className="space-y-2">
              <label className="flex items-center justify-between gap-2">Спосіб оплати
                <select value={method} onChange={e=>setMethod(e.target.value as Method)} disabled={amount === 0}
                  className="max-w-[63%] rounded border border-gray-600 !bg-gray-900 p-2 text-base !text-white">
                  {Object.entries(methods).map(([id,name])=><option key={id} value={id}>{name}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-2 py-1"><input type="checkbox" className="size-5 accent-amber-400"
                checked={credit} onChange={e=>{ setCredit(e.target.checked); setReceived('0') }}/>Залишок за видане — у борг</label>
              {credit && <label className="flex flex-wrap items-center justify-between gap-2">Прийняти зараз, грн
                <input inputMode="decimal" value={received} onChange={e=>setReceived(e.target.value)}
                  className="w-32 rounded border border-gray-600 !bg-gray-900 p-2 text-base !text-white"/>
              </label>}
              {changeDue.field}
              {credit && valid && <p className={overLimit ? 'font-semibold text-amber-300' : 'text-gray-200'}>
                Загальний борг стане {formatMoney(after)}{overLimit && ' · понад ліміт ' + formatMoney(plan.debtLimit!)}
              </p>}
            </fieldset>}
            <p className="text-sm text-gray-300">Локальна каса · без фіскального чека</p>
          </div>}
      </div>
      <footer className="shrink-0 border-t border-gray-600 p-3">
        {error && <p role="alert" className="mb-2 max-h-24 overflow-auto break-words text-sm text-red-300">{error}</p>}
        {plan && <div className="mb-2 flex flex-wrap justify-between gap-x-2 font-semibold text-yellow-300">
          {valid ? <><span>{amount ? methods[method] + ' · ' : 'До сплати '}{formatMoney(amount!)}</span>{debt > 0 && <span className="text-red-300">У борг {formatMoney(debt)}</span>}</>
            : credit && plan.debtLimit === null ? 'Не вдалося звірити борг або ліміт.' : 'Для видачі в борг вкажіть від 0 до суми меншої за ' + formatMoney(plan.due)}</div>}
        <div className="flex gap-2">
          <button type="button" disabled={saving} onClick={cancel} className="rounded-lg border border-gray-500 px-3 py-3 text-sm">Скасувати</button>
          {recheck ? <button type="button" className="flex-1 rounded-lg bg-accent px-2 py-3 font-semibold text-black"
            disabled={saving} onClick={async()=>{setSaving(true);try {await checkResult()}finally{setSaving(false)}}}>Звірити з касою</button>
          : <button type="button" data-issue-part-confirm disabled={!valid || saving || changeDue.blocked || stale} onClick={submit}
            className="flex-1 rounded-lg bg-accent px-2 py-3 font-semibold text-black hover:bg-accent-dark disabled:opacity-40">
            {saving ? 'Видаємо…' : debt > 0 ? 'Видати з боргом' : amount ? 'Оплатити й видати' : 'Видати вибране'}
          </button>}
        </div>
      </footer>
    </section>
  </div>,document.body)
}
