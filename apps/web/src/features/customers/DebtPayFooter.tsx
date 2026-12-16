import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { formatMoney } from '@/lib/utils'

type Props={
  customer:string; remaining?:number; dark?:boolean; children:ReactNode; active:boolean
}

// iOS moves the visual viewport when the keyboard opens, without resizing 100dvh.
// Move only this payment layer. Keep the active field above the sticky confirmation.
export function DebtPayFooter({customer,remaining,dark,children,active}:Props) {
  const footer=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const el=footer.current
    const layer=el?.closest<HTMLElement>('[data-modal-layer],[data-settlement-window]')
    const scroller=el?.closest<HTMLElement>('.overflow-y-auto')
    const name=layer?.querySelector<HTMLElement>('[data-paying-client]')
    if(!layer || !scroller || !el) return
    const previous=[layer.style.top,layer.style.height,layer.style.bottom,scroller.style.maxHeight]
    const view=window.visualViewport
    function restore() {
      if (layer && scroller) [layer.style.top,layer.style.height,layer.style.bottom,scroller.style.maxHeight]=previous
    }
    const showName=()=>{
      if(name && el.firstElementChild instanceof HTMLElement)
        el.firstElementChild.hidden=name.getBoundingClientRect().bottom>scroller.getBoundingClientRect().top
    }
    const fit=()=>{
      if (view && view.scale===1 && view.height<window.innerHeight-1) {
        layer.style.top=view.offsetTop+'px'
        layer.style.height=view.height+'px'
        layer.style.bottom='auto'
        if(dark) scroller.style.maxHeight=Math.max(0,view.height-16)+'px'
      } else restore()
      const input=document.activeElement
      if(input instanceof HTMLInputElement && scroller.contains(input)) {
        const field=input.getBoundingClientRect()
        const bottom=el.getBoundingClientRect().top-6
        const top=scroller.getBoundingClientRect().top+6
        if(field.bottom>bottom) scroller.scrollTop+=field.bottom-bottom
        else if(field.top<top) scroller.scrollTop-=top-field.top
      }
      showName()
    }
    let frame=0
    const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(fit)}
    const observer=new ResizeObserver(schedule)
    observer.observe(scroller)
    observer.observe(el)
    scroller.addEventListener('focusin',schedule)
    scroller.addEventListener('scroll',showName)
    view?.addEventListener('resize',schedule)
    view?.addEventListener('scroll',schedule)
    schedule()
    return ()=>{
      cancelAnimationFrame(frame)
      scroller.removeEventListener('focusin',schedule)
      scroller.removeEventListener('scroll',showName)
      view?.removeEventListener('resize',schedule)
      view?.removeEventListener('scroll',schedule)
      observer.disconnect()
      restore()
    }
  },[active,dark,customer])
  if(!active)return <>{children}</>
  return <div ref={footer} data-debt-footer className={'sticky bottom-0 z-10 space-y-2 pt-1 text-sm '+(dark?'bg-[#1A1A1A] text-gray-100':'bg-white text-slate-900')}>
    <p className="truncate font-semibold" hidden title={customer}>{customer}</p>
    {remaining!=null && <div role="status" data-debt-remainder className="flex flex-wrap items-center justify-between gap-x-2">
      Після оплати залишиться <strong className="tabular-nums">{formatMoney(remaining)}</strong>
    </div>}
    {children}
  </div>
}

export function DebtPayLabel({amount}:{amount?:number|null}) {
  return amount ? <>Погасити <span className="inline-block">{formatMoney(amount)}</span></> : <>Погасити борг</>
}
