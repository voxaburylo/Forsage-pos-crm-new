import { useEffect, useRef, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { toast } from '@/components/ui/Toast'
import { requestDesktopSync } from '@/features/products/productApi'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import { desktopBridge } from '@/lib/desktopBridge'
import { useAuthStore } from '@/stores/authStore'
import { formatOrderNo } from './orderActions'
import { packageLines, type LinkItem, type LinkOrder, type OrderLinkProps } from './orderLinkModel'

export type PackageProps = Pick<OrderLinkProps,'disabled'|'onRefresh'|'onBusy'> & {
  order: LinkOrder & {items:LinkItem[]}
}

/** Для отриманих пакетів зі старих замовлень. Позиції за накладною прив’язують окремо. */
export default function OrderPackageConfirm({order,disabled,onBusy,onRefresh}:PackageProps) {
  const user=useAuthStore(s=>s.session?.user)
  const scope=JSON.stringify([user?.app_metadata?.tenant_id,user?.id,user?.app_metadata?.role])
  const admin=['owner','admin'].includes(user?.app_metadata?.role ?? '')
  const [permitted,permit]=useState('')
  const [draft,open]=useState('')
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const lock=useRef(false)
  const items=packageLines(order)
  const version=JSON.stringify([order.id,order.updated_at,scope])
  const enabled=!!user?.id && (admin || permitted===scope)
  useUnsavedChanges(false,saving)
  useEffect(()=>{
    const read=desktopBridge()?.staff?.myRights
    if (!read || admin) return
    let alive=true
    void read().then(rights=>{if (alive && rights?.receiving===true) permit(scope)}).catch(()=>{})
    return ()=>{alive=false}
  },[scope,admin])
  if (!items.length || !enabled) return null
  const close=()=>{if (!lock.current) open('')}
  const stale=!!draft && draft!==version
  async function save() {
    if (lock.current || disabled || !draft || stale) return
    const confirm=desktopBridge()?.orders?.confirmPackages
    if (!confirm) {setError('Потрібне з’єднання з оновленою касою.');return}
    lock.current=true
    onBusy?.(true)
    setSaving(true)
    setError('')
    try {
      const result=await confirm(order.id,order.updated_at)
      if (result?.id!==order.id || !result.updated_at || result.updated_at===order.updated_at ||
          items.some(item=>!result.items?.some(row=>row.id===item.id && row.product_id && row.item_status==='arrived')))
        throw Error('Каса не підтвердила отримання. Звірте замовлення.')
      requestDesktopSync()
      open('')
      toast.success('Отримання підтверджено. Товар зарезервовано.')
    } catch(e) {
      setError(e instanceof Error?e.message:'Звірте отримання на касі.')
    } finally {
      await onRefresh().catch(()=>toast.error('Оновіть замовлення та звірте отримання.'))
      onBusy?.(false)
      setSaving(false)
      lock.current=false
    }
  }
  return <>
    <div data-order-packages className="mb-2 flex flex-wrap items-center justify-between gap-x-2 rounded-lg bg-amber-50 px-3 py-1 text-sm text-amber-950">
      <span>Без картки · {items.length} поз.</span>
      <button type="button" disabled={disabled || saving} aria-haspopup="dialog"
        className="min-h-10 font-semibold text-blue-800 hover:underline disabled:opacity-60"
        onClick={()=>{setError('');open(version)}}>Підтвердити отримання</button>
    </div>
    <Modal open={!!draft} title={'Отримання · '+formatOrderNo(order)} onClose={close}>
      <div className="space-y-2 text-sm text-slate-800 sm:space-y-3">
        <p className="text-base font-semibold">Товар уже в пакеті й не оприбуткований за накладною?</p>
        <ul className="divide-y divide-slate-200 border-y border-slate-200">
          {items.map(i=><li key={i.id} className="flex justify-between gap-2 py-1.5 sm:py-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">{i.name}{i.sku && !i.name.includes(i.sku) &&
              <span className="block font-mono text-slate-600">{i.sku}</span>}</span>
            <strong className="shrink-0">{i.qty} шт.</strong>
          </li>)}
        </ul>
        <p>Кількість буде додано та зарезервовано для цього замовлення. Оплати не зміняться.</p>
        <p className="rounded-lg bg-amber-50 p-3 text-amber-950">Якщо товар уже в накладній, виберіть «Пов’язати товар».</p>
        {(stale || error) && <p role="alert" className="font-medium text-red-700">
          {stale?'Замовлення змінилося. Відкрийте підтвердження повторно.':error}
        </p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={saving} className="min-h-11 rounded-lg border border-slate-300 px-3 font-medium" onClick={close}>Назад</button>
          <button type="button" data-package-confirm disabled={saving || disabled || stale}
            className="min-h-11 flex-1 rounded-lg bg-yellow-400 px-3 text-base font-semibold text-slate-950 disabled:opacity-50"
            onClick={()=>void save()}>{saving?'Зберігаємо…':'Так, підтвердити'}</button>
        </div>
      </div>
    </Modal>
  </>
}
