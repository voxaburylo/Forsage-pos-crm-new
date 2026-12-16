import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import type {CarRow,OrderExtraCar} from './orderCars'
import {orderSearchFields,restoreLookup,searchLineKey,takeLookup,type OrderSearchMemory} from './orderSearchMemory'
import {useOrderProductSearch} from './useOrderProductSearch'
import {useOrderSearchRows} from './useOrderSearchRows'

type Options={
  id?:string; backupKey:string; customerId:string; version?:string; ready:boolean; desktop:boolean
  backup?:{lookup?:OrderSearchMemory;customerId:string;loadedOrderVersion?:string}|null
  items:CarRow[]; extraCars:OrderExtraCar[]; chooseCar:(key:string|null)=>void
}

function fieldSelector(name:string){
  return name==='discount' ? '[data-line-discount]' : '[data-order-line-'+name+']'
}

/** The form remounts on every account or order change. Resume only after its customer and lines have loaded. */
export function useOrderWorkspace({id,backupKey,customerId,version,ready,desktop,backup,items,extraCars,chooseCar}:Options){
  const source=useOrderProductSearch()
  const searchInputRef=useRef<HTMLInputElement>(null)
  const [replaceIndex,setReplaceIndex]=useState<number|null>(null)
  const pickRequestRef=useRef(0)
  const replacingRef=useRef(false)
  useLayoutEffect(()=>{replacingRef.current=replaceIndex!==null},[replaceIndex])
  const [position,setPosition]=useState<Omit<OrderSearchMemory,'query'>>({})
  const [restored,setRestored]=useState(false)
  const owner=useRef<string>()
  const active=!backupKey.includes(':anonymous:')
  const {search,searchLimit,settledQuery}=source
  const results=useOrderSearchRows({search,searchResults:source.searchResults,replacing:replaceIndex!==null,expanded:position.expanded})
  const setSearch=(q:string)=>{
    setRestored(false)
    setPosition({})
    source.setSearch(q)
  }
  useLayoutEffect(()=>{
    if(!ready || !active)return
    if(owner.current!==undefined){
      if(owner.current && owner.current!==customerId){
        pickRequestRef.current++
        setReplaceIndex(null)
        setSearch('')
      }
      owner.current=customerId
      return
    }
    owner.current=customerId
    const handoff=!backup && id ? takeLookup(backupKey,{id,updated_at:version,customer_id:customerId}) : undefined
    if(handoff?.activeCar && extraCars.some(c=>c.key===handoff.activeCar))chooseCar(handoff.activeCar)
    const saved=backup?.customerId===customerId && backup.loadedOrderVersion===version ? backup.lookup : handoff?.lookup
    const resume=restoreLookup(saved,items)
    if(!resume)return
    const {query,index,limit,...mark}=resume
    setReplaceIndex(index)
    setRestored(true)
    setPosition(mark)
    source.setSearch(query,limit)
    if(!mark.line || !mark.field)return
    const line=Array.from(document.querySelectorAll<HTMLElement>('[data-order-line-key]')).find(el=>el.dataset.orderLineKey===mark.line)
    const input=line?.querySelector<HTMLInputElement>(fieldSelector(mark.field))
    if(input?.offsetParent && desktop)input.focus({preventScroll:true})
    line?.scrollIntoView({block:'nearest'})
  },[ready,active,customerId])

  useEffect(()=>{
    if(!active || !ready)return
    const focus=(event:FocusEvent)=>{
      const input=event.target
      if(input===searchInputRef.current){
        setPosition(current=>current.line ? {...current,line:undefined,field:undefined} : current)
        return
      }
      if(!(input instanceof HTMLInputElement))return
      const line=input.closest<HTMLElement>('[data-order-line-key]')?.dataset.orderLineKey
      const field=orderSearchFields.find(name=>input.matches(fieldSelector(name)))
      if(line && field)setPosition(current=>({...current,line,field}))
    }
    document.addEventListener('focusin',focus)
    return ()=>document.removeEventListener('focusin',focus)
  },[ready,active])

  const {searchRows}=results
  const selected=position.selected
  const selection={
    index:selected ? searchRows.findIndex(row=>row.key===selected) : 0,
    move:(index:number)=>setPosition(current=>({...current,selected:searchRows[index]?.key,visible:undefined})),
  }
  // A manual scroll has no keyboard selection. Remember the row in view, not a stale pixel offset.
  useEffect(()=>{
    if(!search || !active || !ready || selected)return
    let timer:number
    const scroll=()=>{
      clearTimeout(timer)
      timer=window.setTimeout(()=>{
        const box=searchInputRef.current?.getBoundingClientRect()
        if(!box)return
        const row=document.elementFromPoint(box.x+box.width/2,window.innerHeight/2)?.closest<HTMLElement>('[data-order-result-key]')
        const visible=row?.dataset.orderResultKey
        if(visible)setPosition(cur=>cur.visible===visible ? cur : {...cur,visible})
      },120)
    }
    window.addEventListener('scroll',scroll,true)
    return ()=>{clearTimeout(timer);window.removeEventListener('scroll',scroll,true)}
  },[search,active,ready,selected])

  const scrolled=useRef(false)
  useEffect(()=>{
    if(!restored || scrolled.current || selected || position.line || !position.visible || settledQuery!==search.trim())return
    const row=Array.from(document.querySelectorAll<HTMLElement>('[data-order-result-key]'))
      .find(el=>el.offsetParent && el.dataset.orderResultKey===position.visible)
    if(row){scrolled.current=true;row.scrollIntoView({block:'center'})}
  },[restored,selected,position.line,position.visible,settledQuery,search,searchRows])

  const replacing=replaceIndex===null ? undefined : searchLineKey(items[replaceIndex])
  const lookup:OrderSearchMemory|undefined=active && (search || position.line) && (replaceIndex===null || replacing) ?
    {...position,query:search,limit:searchLimit,replacing} : undefined
  return {...source,...results,searchInputRef,setSearch,replaceIndex,setReplaceIndex,pickRequestRef,replacingRef,selection,lookup,
    restored,showAll:position.showAll,onShowAll:()=>setPosition(cur=>({...cur,showAll:true})),
    searchFocus:{...results.searchFocus,onExpand:()=>setPosition(cur=>({...cur,expanded:true}))}}
}
