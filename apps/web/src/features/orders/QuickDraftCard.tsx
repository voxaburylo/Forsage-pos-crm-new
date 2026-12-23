import { Pencil, Trash2 } from 'lucide-react'
import { CopyValue } from '@/components/CopyValue'
import { formatDateTime } from '@/lib/utils'
import { orderContact, quickDraftChecked } from './quickDraft'
import type { DraftOrderCard } from './DraftsGrid'
import { compactSearchText, orderSearchWords } from './orderListFilter'

type Props = {
  busy:boolean
  canDelete:boolean
  draft:DraftOrderCard
  lines:string[]
  search?:string
  onOpen:()=>void
  onEdit:()=>void
  onDelete:()=>void
}

/** The query may include the customer or words from different lines. Keep original indices for checkmarks. */
export function quickDraftPreview(lines:readonly string[],search='') {
  const words=orderSearchWords(search.toLowerCase()).map(word=>({word,compact:compactSearchText(word)}))
  const rows=lines.map((line,index)=>{
    const value=line.toLowerCase(),compactValue=compactSearchText(line)
    const hits=words.filter(({word,compact})=>value.includes(word) || (compact.length>=3 && compactValue.includes(compact))).length
    return {line,index,hits}
  })
  if(words.length)rows.sort((a,b)=>b.hits-a.hits || a.index-b.index)
  return rows.slice(0,5)
}

export function QuickDraftCard({draft,lines,search,busy,canDelete,onOpen,onEdit,onDelete}:Props) {
  const number=draft.order_number ? '№'+draft.order_number : ''
  const {name,phone}=orderContact(draft)
  const checked=quickDraftChecked(draft)
  const vin=draft.vehicle_info?.vin
  const disabled=busy || !!draft.lan_sync
  return <article data-draft-card data-quick-draft-card className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white shadow-sm">
    <button type="button" disabled={disabled} className="min-w-0 flex-1 rounded-t-2xl p-4 text-left text-sm hover:bg-slate-50"
      onClick={onOpen} aria-label={'Відкрити чернетку '+number}>
      <span className="flex flex-wrap items-center justify-between gap-1 text-slate-600">
        <span className="font-medium">Чернетка {number}</span>
        <span>{formatDateTime(draft.updated_at || draft.created_at)}</span>
      </span>
      {name && name !== phone && <span className="mt-2 block truncate text-base font-semibold">{name}</span>}
      <span className="mt-3 block space-y-1.5">
        {quickDraftPreview(lines,search).map(({line,index:i,hits})=><span key={i} data-draft-match={hits || undefined}
          className={'flex items-start gap-2 '+(hits ? 'rounded bg-amber-100' : '')}>
          <span className="text-slate-500">{i+1}.</span>
          <span className={'min-w-0 [overflow-wrap:anywhere] '+(hits?'':'line-clamp-2 ')+(checked.includes(i)?'text-slate-500 line-through':'font-medium text-slate-900')}>{line}</span>
        </span>)}
        {lines.length>5 && <span className="block text-slate-600">Ще {lines.length-5}</span>}
        {!lines.length && !draft.items.length && <span className="block text-slate-500">Список порожній</span>}
      </span>
      {draft.items.length>0 && <span className="mt-2 block font-medium text-emerald-800">У замовленні · {draft.items.length} поз.</span>}
      {draft.lan_sync && <span className="mt-2 block text-amber-800">{draft.lan_sync?.message}</span>}
    </button>
    {/* 23.12.2026: телефон і VIN копіюються — раніше вони були частиною кнопки, що відкриває чернетку. */}
    {(phone || vin) && <div className="flex flex-wrap items-center gap-x-2 px-3 text-sm">
      {phone && <CopyValue value={phone} label="Телефон" className="break-all tabular-nums text-slate-700" />}
      {vin && <CopyValue value={vin} label="VIN" className="break-all font-mono text-slate-700" />}
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-1 border-t border-slate-100 px-3 py-2">
      <div className="flex">
        {!draft.items.length && <button type="button" aria-label="Редагувати список" title="Редагувати список" disabled={disabled}
          className="grid size-11 md:size-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100" onClick={onEdit}><Pencil size={16}/></button>}
        {canDelete && <button type="button" aria-label="Видалити чернетку" title="Видалити чернетку" disabled={disabled}
          className="grid size-11 md:size-9 place-items-center rounded-lg text-red-700 hover:bg-red-50" onClick={onDelete}><Trash2 size={16}/></button>}
      </div>
      <button type="button" data-draft-continue disabled={disabled} onClick={onOpen}
        className="min-h-11 md:min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50">
        До замовлення
      </button>
    </div>
  </article>
}
