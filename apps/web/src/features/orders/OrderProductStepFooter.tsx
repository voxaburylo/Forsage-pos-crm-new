import { Button } from '@/components/ui'
import { ArrowRight } from 'lucide-react'
import { formatMoney } from '@/lib/utils'
import { useLayoutEffect, useRef } from 'react'

export function focusOrderPurchase() {
  window.requestAnimationFrame(()=>{
    const field=document.querySelector<HTMLInputElement>('[data-order-line-buy][aria-invalid="true"]')
    if (!field) return
    field.scrollIntoView({block:'center'})
    field.focus({preventScroll:true})
  })
}

type Props={
  lineCount:number
  hasItems:boolean
  missing:boolean
  toPay:number
  next:()=>void
  saveDraft:()=>void
}

export function OrderProductStepFooter({lineCount,hasItems,missing,toPay,next,saveDraft}:Props) {
  const footer = useRef<HTMLDivElement>(null)
  const previous = useRef(lineCount)
  useLayoutEffect(()=>{
    const added = lineCount > previous.current
    previous.current = lineCount
    const bar = footer.current
    if (!added || !bar) return
    // Якщо низ нового рядка опинився під кнопками, показуємо також постачальника.
    // Не відводимо від пошуку, коли довгий список продовжується за екраном.
    const lines = bar.parentElement?.querySelectorAll<HTMLElement>('[data-order-line]')
    const last = lines?.[lines.length-1]
    if (!last) return
    const frame = requestAnimationFrame(()=>{
      const bounds = last.getBoundingClientRect()
      const edge = bar.getBoundingClientRect().top
      if (bounds.top>=edge || bounds.bottom<=edge || bounds.height>=edge) return
      const old = last.style.scrollMarginBottom
      last.style.scrollMarginBottom = Math.max(0,window.innerHeight-edge+8)+'px'
      last.scrollIntoView({block:'nearest',behavior:'instant'})
      last.style.scrollMarginBottom = old
    })
    return ()=>cancelAnimationFrame(frame)
  },[lineCount])
  return <div ref={footer} className="sticky bottom-0 z-10 mt-auto border-t border-gray-200 bg-white py-2">
    <div className="mb-2 flex items-center justify-between gap-2 text-sm font-medium">
      До сплати <strong className="text-base tabular-nums">{formatMoney(toPay)}</strong>
    </div>
    {missing && <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm" data-purchase-required>
      <span role="status" className="font-medium text-amber-900">Для оформлення вкажіть закупку.</span>
      <button type="button" className="min-h-11 font-medium text-gray-800 underline underline-offset-4" onClick={saveDraft}>Зберегти чернетку</button>
    </div>}
    <div className="flex items-center justify-between gap-2">
      <Button className="min-h-11 w-full bg-slate-800 !py-1 text-sm text-white hover:bg-slate-900" disabled={!hasItems} onClick={missing ? focusOrderPurchase : next}>
        {missing ? 'До закупки' : 'Далі'}<ArrowRight size={18} />
      </Button>
    </div>
  </div>
}
