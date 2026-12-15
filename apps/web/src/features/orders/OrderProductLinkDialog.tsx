import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, Plus, Search } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { toast } from '@/components/ui/Toast'
import { productApi, requestDesktopSync } from '@/features/products/productApi'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import { desktopBridge } from '@/lib/desktopBridge'
import { formatMoney } from '@/lib/utils'
import { useAuthStore } from '@/stores/authStore'
import { availableStock, type Product } from '@/types/product'
import { formatOrderNo } from './orderActions'
import { exactCard, linkCandidates, linkInput, sameSku, waitingRequired, type OrderLinkProps } from './orderLinkModel'

function actor() {
  const user=useAuthStore.getState().session?.user
  return user && JSON.stringify([user.id,user.app_metadata?.tenant_id,user.app_metadata?.role])
}

function useLocalCards(query:string) {
  const [attempt,retry]=useState(0)
  const [results,setResults]=useState<{key:string;rows:Product[];error?:string}>()
  const key=JSON.stringify([query,attempt])
  useEffect(()=>{
    if (!query) return
    let active=true
    const timer=setTimeout(async()=>{
      try {
        if (!desktopBridge()?.catalog?.searchProducts) throw Error()
        const {data}=await productApi.search(query,20,{silent:true})
        if (active) setResults({key,rows:linkCandidates(data,query)})
      } catch {
        if (active) setResults({key,rows:[],error:'Не вдалося перевірити каталог.'})
      }
    },180)
    return ()=>{active=false;clearTimeout(timer)}
  },[key,query])
  const current=query && results?.key===key ? results : undefined
  return {rows:current?.rows ?? [],loading:!!query && !current,error:current?.error,retry:()=>retry(n=>n+1)}
}

function ProductSummary({product,query,purchase}:{product:Product;query:string;purchase:boolean}) {
  const stock=availableStock(product)
  const exact=exactCard(product,query)
  return <>
    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
      <strong className="font-mono">{product.sku}</strong>
      {exact && <span className="text-sm font-medium text-blue-700">{exact}</span>}
    </div>
    <div>{product.name}</div>
    <div className="flex flex-wrap gap-x-3 text-sm text-slate-600">
      {product.brand?.name && <span>{product.brand.name}</span>}
      {product.barcode && <span>{product.barcode}</span>}
      {product.storage_bin && <span>Полиця {product.storage_bin}</span>}
    </div>
    <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 tabular-nums">
      <span className={stock>0?'text-emerald-800':'text-amber-800'}>Доступно {Number.isFinite(stock)?stock:'—'} {product.unit}</span>
      <b>{formatMoney(product.retail_price)}</b>
    </div>
    {purchase && product.purchase_price>0 && <div className="text-sm text-slate-600">Закупка {formatMoney(product.purchase_price)}</div>}
  </>
}

export default function OrderProductLinkDialog({order,item,disabled,onBusy,onRefresh,onClose}:OrderLinkProps & {onClose:()=>void}) {
  const [initial]=useState(()=>({actor:actor(),version:order.updated_at,order:order.id,item:item.id}))
  const [query,setQuery]=useState(item.sku?.trim() || item.name.trim())
  const [product,select]=useState<Product|null>(null)
  const [creating,setCreating]=useState(false)
  const [sku,setSku]=useState(item.sku?.trim() || '')
  const [confirmed,confirm]=useState(false)
  const [error,setError]=useState('')
  const [saving,setSaving]=useState(false)
  const [access,setAccess]=useState({purchase:false,create:false})
  const lock=useRef(false)
  const active=useRef(true)
  const user=useAuthStore(s=>s.session?.user)
  const admin=['owner','admin'].includes(user?.app_metadata?.role ?? '')
  const stale=!initial.actor || initial.actor!==actor() || initial.order!==order.id || initial.item!==item.id || initial.version!==order.updated_at
  const version=useRef(order.updated_at)
  useLayoutEffect(()=>{version.current=order.updated_at},[order.updated_at])
  useUnsavedChanges(false,saving)
  useEffect(()=>{
    active.current=true
    let mounted=true
    const rights=desktopBridge()?.staff?.myRights
    if (rights) void rights().then(info=>{
      if (mounted) setAccess({purchase:info?.purchase_prices===true,create:info?.receiving===true})
    }).catch(()=>{})
    return ()=>{mounted=false;active.current=false}
  },[])
  const canCreate=admin || access.create
  const newCode=sku.trim() || item.sku?.trim() || ''
  const search=creating ? newCode || item.name.trim() : query.trim()
  const {rows,loading,error:searchError,retry}=useLocalCards(search)
  const duplicate=creating && rows.find(p=>sameSku(p.sku,newCode) || (!newCode && p.name.trim().toUpperCase()===item.name.trim().toUpperCase()))
  const waiting=waitingRequired(item,product)
  const busy=disabled || saving
  const back=()=>{select(null);setCreating(false);confirm(false);setError('');retry()}
  const block=busy || stale || (waiting && !confirmed) || (creating && (!canCreate || loading || !!searchError || !!duplicate))

  async function commit() {
    if (lock.current || block || (!product && !creating)) return
    lock.current=true
    setSaving(true)
    setError('')
    onBusy?.(true)
    let sent=false
    try {
      if (product) {
        if (!desktopBridge()?.catalog?.findById) throw Error('Перевірте зв’язок з касою.')
        const {data:fresh}=await productApi.get(product.id)
        if (!fresh.is_active || fresh.is_service || fresh.id!==product.id || fresh.updated_at!==product.updated_at ||
            fresh.sku!==product.sku || fresh.name!==product.name || availableStock(fresh)!==availableStock(product)) {
          back()
          throw Error('Картка або залишок змінилися. Виберіть товар ще раз.')
        }
      }
      if (!active.current || actor()!==initial.actor || initial.version!==version.current) throw Error('Замовлення змінилося. Звірте позицію.')
      const link=desktopBridge()?.orders?.linkProduct
      if (!link) throw Error('Для прив’язки потрібен зв’язок з оновленою касою.')
      const input=linkInput(order,item,product,newCode,confirmed)
      sent=true
      const result=await link(order.id,item.id,input)
      const updated=result?.order
      const saved=updated?.items?.find((row:{id:string})=>row.id===item.id)
      if (updated?.id!==order.id || !updated.updated_at || updated.updated_at===order.updated_at ||
          !saved?.product_id || (product && saved.product_id!==product.id))
        throw Error('Каса не підтвердила прив’язку. Звірте замовлення.')
      requestDesktopSync()
      if (active.current && actor()===initial.actor) {
        if (result.awaiting_invoice) toast.success('Картку пов’язано. Чекаємо на прихід за накладною.')
        else toast.success(result.created?'Картку створено без оприбуткування.':'Картку пов’язано.')
        onClose()
      }
    } catch(e) {
      if (active.current) setError(e instanceof Error?e.message:'Звірте прив’язку з касою.')
    } finally {
      if (sent && actor()===initial.actor) await onRefresh().catch(()=>toast.error('Оновіть замовлення та перевірте прив’язку.'))
      if (active.current) setSaving(false)
      lock.current=false
      onBusy?.(false)
    }
  }

  return <Modal title={'Пов’язати товар · '+formatOrderNo(order)} open onClose={()=>{if(!lock.current) onClose()}}>
    <div data-product-link-dialog className="space-y-3 text-sm text-slate-900 [overflow-wrap:anywhere]">
      <div className="space-y-1">
        <div className="font-semibold">{item.name}</div>
        <p className="flex flex-wrap gap-x-3 text-slate-600">
          {item.sku && <span className="font-mono">{item.sku}</span>}
          <span>У замовленні {item.qty} × {formatMoney(item.sell_price)}</span>
        </p>
      </div>
      {stale ? <p role="alert" className="text-red-700">Замовлення або працівник змінилися. Відкрийте вибір повторно.</p> :
      !creating && !product ? <>
        <label className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:ring-2 focus-within:ring-amber-400">
          <Search size={18} className="shrink-0 text-slate-500" aria-hidden/>
          <input type="search" value={query} onChange={e=>{setQuery(e.target.value);setError('')}} autoComplete="off" data-scan-field
            aria-label="Пошук складської картки" placeholder="Артикул, штрихкод або назва" disabled={busy}
            className="min-h-11 min-w-0 flex-1 text-base outline-none" onFocus={event=>event.currentTarget.select()}/>
        </label>
        {loading ? <p role="status">Шукаємо…</p> : searchError ?
          <p role="alert">{searchError} <button type="button" className="font-medium text-blue-700" onClick={retry}>Повторити</button></p> :
          !search ? <p>Введіть артикул, штрихкод або назву.</p> : rows.length ?
          <div className="max-h-[37dvh] divide-y divide-slate-200 overflow-y-auto rounded-xl border border-slate-200">
            {rows.map(p=><button type="button" key={p.id} disabled={busy} data-link-candidate={p.id}
              onClick={()=>{select(p);setError('')}} className="block w-full p-3 text-left hover:bg-amber-50">
              <ProductSummary product={p} query={search} purchase={admin || access.purchase}/>
            </button>)}
          </div> : <p role="status" className="text-slate-600">Карток не знайдено.</p>}
        {canCreate && <button type="button" className="inline-flex min-h-10 items-center gap-1 font-semibold text-blue-700" disabled={busy}
          onClick={()=>{setCreating(true);setError('')}}><Plus size={16} aria-hidden/> Створити картку</button>}
      </> : <>
        <button type="button" className="inline-flex min-h-9 items-center gap-1 font-medium text-blue-700" disabled={saving} onClick={back}>
          <ArrowLeft size={16} aria-hidden/> До пошуку
        </button>
        {product ? <div className="rounded-xl border border-slate-200 p-3">
          <ProductSummary product={product} query={search} purchase={admin || access.purchase}/>
          {item.sku && !sameSku(product.sku,item.sku) && <p className="mt-2 font-medium text-amber-800">Артикул відрізняється. Звірте деталь.</p>}
        </div> : <>
          <label className="block font-medium">Артикул нової картки
            <input className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 text-base" value={sku} disabled={busy} maxLength={100}
              onChange={e=>{setSku(e.target.value);confirm(false);setError('')}} autoComplete="off" placeholder={item.sku || 'Автоматичний код'}/>
          </label>
          {loading ? <p role="status">Перевіряємо артикул…</p> : searchError ? <p role="alert" className="text-red-700">{searchError}</p> :
            duplicate ? <button type="button" className="block w-full rounded-xl border border-amber-300 p-3 text-left" disabled={busy}
              onClick={()=>{setQuery(search);select(duplicate);setCreating(false);confirm(false)}}>
              <b className="text-amber-800">Така картка вже є. Вибрати її</b>
              <ProductSummary product={duplicate} query={search} purchase={admin || access.purchase}/>
            </button> : <p>Нова картка матиме нульовий залишок.</p>}
        </>}
        {!duplicate && <>
          {waiting && <label className="flex cursor-pointer items-center gap-2 rounded-lg bg-amber-50 p-3 text-amber-950">
            <input type="checkbox" className="h-5 w-5 shrink-0" checked={confirmed} disabled={busy} onChange={e=>confirm(e.target.checked)}/>
            <span>Недостатньо товару. Повернути позицію в «Чекаємо» до приходу за накладною.</span>
          </label>}
          <p className="text-slate-600">Ціна замовлення й оплата не зміняться.</p>
          <button type="button" data-confirm-link disabled={block} onClick={()=>void commit()}
            className="min-h-11 w-full rounded-xl bg-yellow-400 px-3 py-2 text-base font-semibold hover:bg-yellow-500 disabled:opacity-50">
            {saving ? 'Зберігаємо…' : creating ? 'Створити та пов’язати' : 'Пов’язати з позицією'}
          </button>
        </>}
      </>}
      {error && !stale && <p role="alert" className="font-medium text-red-700">{error}</p>}
    </div>
  </Modal>
}
