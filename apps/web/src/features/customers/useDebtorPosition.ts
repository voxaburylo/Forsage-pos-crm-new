import { useEffect } from 'react'
import { useListViewState } from '@/hooks/useViewNavigation'

type Position={id:string; index:number; top:number; pay:boolean}

export function useDebtorPosition(waiting:boolean) {
  const [saved,remember]=useListViewState<Position|null>('debtors:position',null)
  useEffect(()=>{
    if(waiting || !saved)return
    const frame=requestAnimationFrame(()=>{
      const rows=Array.from(document.querySelectorAll<HTMLElement>('[data-debtor]'))
      const index=rows.findIndex(row=>row.dataset.debtor===saved.id)
      // After a repayment the debtor can leave the list or move far down it.
      // Stay at the same place and don't leave a different client's pay button armed.
      const same=index>=0 && (!saved.pay || Math.abs(index-saved.index)<=1)
      const row=rows[same?index:Math.min(saved.index,rows.length-1)]
      if (row) {
        const action=row.querySelector<HTMLElement>(same&&saved.pay?'[data-open-repayment]':'button')
        action?.focus({preventScroll:true})
        const scroll=row.closest<HTMLElement>('#app-main-scroll, .overflow-y-auto, .overflow-auto') ?? document.scrollingElement
        if (scroll) scroll.scrollTop+=row.getBoundingClientRect().top-saved.top
      } else document.querySelector<HTMLElement>('[data-debtors] input')?.focus({preventScroll:true})
      remember(null)
    })
    return ()=>cancelAnimationFrame(frame)
  },[saved,waiting,remember])
  return (button:HTMLButtonElement,id:string,pay=false)=>{
    const row=button.closest<HTMLElement>('[data-debtor]')
    if(row && row.parentElement)remember({id,index:Array.from(row.parentElement.children).indexOf(row),top:row.getBoundingClientRect().top,pay})
  }
}
