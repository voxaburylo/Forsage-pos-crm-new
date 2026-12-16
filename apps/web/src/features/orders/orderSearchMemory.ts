import type { CarRow } from './orderCars'

/** Only navigation data. Never replay supplier answers, prices, a scan or a queued Enter. */
export type OrderSearchMemory = {
  query:string
  selected?:string
  visible?:string
  expanded?:boolean
  showAll?:boolean
  limit?:number
  replacing?:string
  field?:string
  line?:string
}

export const searchLineKey=(line?:CarRow)=>line?.id || line?.local_key
export const orderSearchFields=['name','sku','buy','qty','sell','discount'] as const

export function restoreLookup(memory:OrderSearchMemory|undefined, rows:readonly CarRow[]) {
  if(!memory || typeof memory.query!=='string' || memory.query.length>500)return null
  const index=memory.replacing ? rows.findIndex(row=>searchLineKey(row)===memory.replacing) : null
  // A missing replacement target must never turn a replacement into an addition.
  if(index===-1)return null
  const field=orderSearchFields.find(name=>name===memory.field)
  const key=memory.line && rows.some(row=>searchLineKey(row)===memory.line) ? memory.line : undefined
  return {query:memory.query, index, selected:typeof memory.selected==='string'?memory.selected:undefined,
    visible:typeof memory.visible==='string'?memory.visible:undefined,
    expanded:memory.expanded===true, showAll:memory.showAll===true,
    limit:Number.isInteger(memory.limit)?memory.limit:undefined,field,line:key}
}

// A new form is always blank. Hand off its position only to its newly assigned draft id.
function transferKey(backupKey:string,id:string){
  const user=/^forsage:order-form:v1:([^:]+):([^:]+):/.exec(backupKey)
  return user && user[2]!=='anonymous' && id ? user[0]+'resume-draft:'+id : ''
}
type Target = {id:string;updated_at?:string;customer_id?:string|null}
type SavedDraftPosition={lookup?:OrderSearchMemory;activeCar?:string|null;updated_at:string;customerId:string}
export function transferLookup(backupKey:string,draft:Target,form:{
  lookup?:OrderSearchMemory; activeCar?:string|null; customerId?:string
  items:ReadonlyArray<CarRow & {name:string;sku:string}>
},items:ReadonlyArray<{id?:string}>){
  const key=transferKey(backupKey,draft.id)
  if(!key || !draft.updated_at || (!form.lookup && !form.activeCar))return
  const rows=form.items.filter(row=>row.name.trim() || row.sku.trim())
  const remap=(line:string)=>items[rows.findIndex(row=>searchLineKey(row)===line)]?.id
  let lookup=form.lookup && {...form.lookup}
  if(lookup?.line)lookup.line=remap(lookup.line)
  if(lookup?.replacing){
    const replacing=remap(lookup.replacing)
    lookup=replacing ? {...lookup,replacing} : undefined
  }
  const saved:SavedDraftPosition={lookup,activeCar:form.activeCar,updated_at:draft.updated_at,customerId:form.customerId ?? ''}
  try{sessionStorage.setItem(key,JSON.stringify(saved))}catch{ /* optional navigation only */ }
}

export function takeLookup(backupKey:string,target:Target):SavedDraftPosition|undefined {
  const key=transferKey(backupKey,target.id)
  if(!key)return
  try{
    const raw=sessionStorage.getItem(key)
    if(!raw)return
    sessionStorage.removeItem(key)
    const data:SavedDraftPosition=JSON.parse(raw)
    if(data.updated_at===target.updated_at && data.customerId===(target.customer_id ?? ''))return data
  }catch{ /* stale or invalid position */ }
}
