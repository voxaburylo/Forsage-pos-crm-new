import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useAuthStore } from '@/stores/authStore'
import { InlinePickingItems } from '@/features/inventory/InlinePickingItems'
import type { InlinePickingProps } from '@/features/inventory/useInlinePicking'
import { settlementAccess } from './orderSettlementText'
import { receivedUnits } from './receivedUnits'
import type { DisplayRights } from './inlineIssueApi'
import { allowIssueChoice, changeIssueLine, issueCount, issueRemainders, issueSelection, type IssueSelection } from './inlineIssueModel'

type Props = InlinePickingProps & {
  rights:DisplayRights
  selection:IssueSelection
  onSelection:(value:IssueSelection)=>void
  locked:boolean
}

/** Фізична збірка й кількість, яку забирають, змінюються незалежно в тому самому рядку. */
export function OrderPickAndSelect({rights,selection,onSelection,locked,...props}:Props) {
  const [edit,setEdit] = useState(false)
  const role = useAuthStore(s=>s.session?.user?.app_metadata?.role)
  const {access,issue:sale} = settlementAccess(role,rights)
  const choice = issueSelection(props.order,selection)
  const selectable = access && props.order.customer?.id && choice.available.length>0 && allowIssueChoice(choice,sale)
  const editing = !!selectable && (edit || !choice.lines.length)
  const heading = selectable ? <div className="flex min-w-0 grow flex-wrap items-center justify-between gap-1">
    <h3 className="text-base font-semibold">{choice.lines.length?'Видаємо '+issueCount(choice):'Що видати?'}</h3>
    <button type="button" data-inline-issue-lines className="inline-flex min-h-11 md:min-h-9 items-center gap-1 rounded-lg px-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
      disabled={locked || !choice.lines.length} aria-expanded={editing} onClick={()=>setEdit(!edit)}>
      {editing?'Готово':'Змінити'} <ChevronDown size={16} className={editing?'rotate-180':''} aria-hidden />
    </button>
  </div> : undefined
  return <InlinePickingItems {...props} issueHeading={heading} issueNotes={issueRemainders(choice)}
    issueLine={item=>{
      const verified=receivedUnits(item)
      if (verified && !props.order.customer?.id) return <p className="text-amber-800">Для видачі частини виберіть клієнта.</p>
      if (verified ? !sale : (!editing || !choice.available.some(line=>line.id===item.id)))return null
      const max=verified||item.qty
      const included=choice.lines.some(line=>line.id===item.id)
      const change=(value:string|null)=>onSelection(changeIssueLine(choice,item.id,value))
      return <div className="mt-1 flex flex-wrap items-center justify-between gap-1 rounded-lg bg-slate-50 px-2 py-1">
        <label className="inline-flex min-h-11 md:min-h-9 items-center gap-2 font-medium">
          <input type="checkbox" checked={included} data-inline-issue-line={item.id} disabled={locked}
            aria-label={'До видачі · '+item.name} className="size-5 accent-slate-700"
            onChange={e=>change(e.target.checked?String(max):null)}/>
          {verified?'Товар звірено · до видачі':'До видачі'}
        </label>
        {sale && included && max>1 && Number.isInteger(max) && editing &&
          <input type="number" inputMode="numeric" min={1} max={max} step={1} disabled={locked}
            className="h-10 w-20 rounded-lg border border-slate-300 bg-white px-2 text-base"
            aria-label={'Видати '+item.name} data-inline-issue-qty={item.id} data-scanner-ignore="true"
            value={selection[choice.receiptKeys.get(item.id)??item.id]??String(max)} onChange={e=>change(e.target.value)} />}
      </div>
    }} />
}
