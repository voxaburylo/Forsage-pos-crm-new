import { lazy, Suspense, useState } from 'react'
import { Link2 } from 'lucide-react'
import { desktopBridge } from '@/lib/desktopBridge'
import { canLinkItem, packageLines, type OrderLinkProps } from './orderLinkModel'
import type { PackageProps } from './OrderPackageConfirm'

const LinkDialog = lazy(()=>import('./OrderProductLinkDialog'))
const PackageConfirm = lazy(()=>import('./OrderPackageConfirm'))

export function UnlinkedPackages(props: PackageProps) {
  if (!desktopBridge()?.orders?.confirmPackages || !packageLines(props.order).length) return null
  return <Suspense fallback={null}><PackageConfirm {...props}/></Suspense>
}

export function OrderProductLink(props: OrderLinkProps) {
  const [open,setOpen]=useState(false)
  const {order,item,disabled}=props
  if (!canLinkItem(order,item)) return null
  if (!order.updated_at || !desktopBridge()?.orders?.linkProduct)
    return <span className="font-medium text-amber-800" title="Потрібен зв’язок з оновленою касою">Без картки товару</span>
  return <>
    <button type="button" data-order-product-link={item.id} disabled={disabled} aria-haspopup="dialog"
      title="Без картки товару" aria-label={'Пов’язати товар · '+item.name}
      className="inline-flex min-h-9 items-center gap-1 rounded-lg px-1 text-sm font-medium text-amber-900 underline decoration-amber-500 underline-offset-4 hover:bg-amber-50 disabled:opacity-60"
      onClick={event=>{event.stopPropagation();setOpen(true)}}>
      <Link2 size={16} aria-hidden/> Пов’язати товар
    </button>
    {open && <Suspense fallback={<span role="status">Відкриваємо…</span>}>
      <LinkDialog {...props} onClose={()=>setOpen(false)}/>
    </Suspense>}
  </>
}
