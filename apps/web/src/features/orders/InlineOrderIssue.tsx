import { useEffect, useRef, useState } from 'react'
import type { EnrichedCustomerOrder } from '@/features/inventory/pickingApi'
import { useAuthStore } from '@/stores/authStore'
import { useWritesToMainPc } from '@/lib/mainPcData'
import { formatMoney } from '@/lib/utils'
import { parseCustomerMoney } from '@/features/customers/customerUi'
import { toast } from '@/components/ui/Toast'
import { settlementAccess } from './orderSettlementText'
import { orderPaidAmount } from './orderMoney'
import { issueContents, issueSelection, issueAmounts, type IssueSelection } from './inlineIssueModel'
import { inlineAccess, openIssueShift, PaymentRecorded, quoteIssue, submitIssue,
  type InlineMethod, type IssueAccess, type IssueActor, type IssueResult } from './inlineIssueApi'

type Props = {
  order:EnrichedCustomerOrder
  onRefresh:()=>Promise<void>
  onBusy:(busy:boolean)=>void
  disabled:boolean
  onIssued?:(result:IssueResult)=>void
}
type Quote = Awaited<ReturnType<typeof quoteIssue>>
const issueVersion = (order:EnrichedCustomerOrder) => JSON.stringify([issueContents(order),order.updated_at,orderPaidAmount(order)])
const problem = (e:unknown) => e instanceof Error ? e.message : 'Перевірте зв’язок із головним ПК.'
const primary = 'min-h-11 rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600'
const field = 'min-h-10 max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-amber-500'

export function InlineOrderIssue(props:Props) {
  const user = useAuthStore(s => s.session?.user)
  const role = user?.app_metadata?.role
  const linked = useWritesToMainPc()
  const {order} = props
  if (!linked || !user?.id || !role || !settlementAccess(role).access || order.lan_sync ||
    !issueSelection(order).available.length || ['completed','archived','canceled','lead','quoted'].includes(order.status)) return null
  return <IssueForm key={[order.id,order.customer?.id,user.id,role].join(':')} actor={{id:user.id,role}} {...props} />
}

function IssueForm({order,actor,disabled,onBusy,onRefresh,onIssued}:Props & {actor:IssueActor}) {
  const [selected,setSelected] = useState<IssueSelection>({})
  const [method,setMethod] = useState<InlineMethod>('cash')
  const [creditFor,setCreditFor] = useState('')
  const [received,setReceived] = useState('0')
  const [opening,setOpening] = useState('')
  const [approved,setApproved] = useState('')
  const [duplicate,setDuplicate] = useState('')
  const [repeat,setRepeat] = useState(false)
  const [revision,setRevision] = useState(0)
  const [rights,setRights] = useState<{value?:IssueAccess;error?:string}>({})
  const [quote,setQuote] = useState<{key:string;value?:Quote;error?:string}>()
  const [busy,setBusy] = useState(false)
  const [success,setSuccess] = useState('')
  const [error,setError] = useState('')
  const [blocked,setBlocked] = useState('')
  const lock = useRef(false)

  const customerId = order.customer?.id
  const choice = issueSelection(order,selected)
  const {available,partial,lines} = choice
  const {id,role} = actor
  useEffect(() => {
    let cancelled = false
    setRights({})
    inlineAccess({id,role},customerId).then(value => {
      if (!cancelled) setRights({value})
    }).catch(e => { if (!cancelled) setRights({error:problem(e)}) })
    return () => { cancelled=true }
  },[id,role,customerId,revision])

  const access = rights.value
  // An identical refresh must preserve quantities and must not start another till preview.
  const version = issueVersion(order)
  // A scan, another employee's edit or an extra prepayment changes the approved balance.
  const credit = creditFor === version
  const key = JSON.stringify([version,lines,choice.error,access,partial && access?.sale ? false : credit,revision])
  useEffect(() => {
    if (!access || choice.error || (partial && access.sale && !access.shift)) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      quoteIssue(order,choice,access,credit).then(value => {
        if (!cancelled) setQuote({key,value})
      }).catch(e => { if (!cancelled) setQuote({key,error:problem(e)}) })
    },partial ? 120 : 0)
    return () => { cancelled = true; window.clearTimeout(timer) }
    // key includes all amounts, identities, status, picked lines, rights and shift.
  },[key])

  const current = quote?.key === key ? quote : undefined
  const plan = current?.value
  const due = plan?.due ?? 0
  const useDebt = credit && due > 0
  const tender = useDebt && access?.sale ? parseCustomerMoney(received) : 0
  const {amount,debt,after,over,error:invalid} = issueAmounts(due,tender,useDebt,plan?.currentDebt ?? 0,plan?.debtLimit ?? null)
  const signature = JSON.stringify([key,method,amount,debt,after,plan?.token,plan?.debtLimit])
  const needsShift = access?.sale && !access.shift && (partial || amount > 0)
  const cash = opening.trim() ? parseCustomerMoney(opening) : 0
  const limited = over && approved !== signature
  const repeatWarning = duplicate === signature
  const missingApproval = !access?.sale && due > 0 && !credit
  const unsupported = (amount > 0 && ((method === 'account' && amount > (access?.account ?? 0)) ||
    (method === 'bonus' && (partial || amount > (access?.bonus ?? 0)))))
  const frozen = busy || disabled || !!success
  const retry = !!rights.error || !!current?.error || blocked === version
  const canSubmit = plan && access && !frozen && !retry && !invalid && !limited && !unsupported &&
    !choice.error && !needsShift && !missingApproval && (!repeatWarning || repeat)

  function resetConfirmations() {
    setError('')
    setRepeat(false)
    setApproved('')
  }
  function changeQty(lineId:string,value:string|null) {
    resetConfirmations()
    const picked = Object.fromEntries(lines.map(i => [i.id,String(i.qty)]))
    setSelected({...picked,[lineId]:value})
    setCreditFor('')
    setReceived('0')
    setMethod('cash')
  }
  async function run(kind:'issue'|'open'|'refresh') {
    if (lock.current || frozen || (kind==='issue' && !canSubmit)) return
    lock.current = true
    setBusy(true)
    onBusy(true)
    setError('')
    let result:IssueResult|undefined
    try {
      if (kind==='open') {
        if (cash == null || !needsShift) return
        await openIssueShift(actor,cash)
        setRevision(n=>n+1)
        return
      }
      if (kind==='issue' && plan && access) {
        result = await submitIssue({actor,order,choice,plan,access,method,credit:useDebt,amount,
          limitConfirmed:approved===signature,repeat:repeatWarning && repeat})
        setSuccess(result.message)
        if (onIssued) onIssued(result)
        else toast.success(result.message)
      }
      await onRefresh()
      if (kind==='refresh') setRevision(n=>n+1)
    } catch (e) {
      if (result) { toast.warning('Видача пройшла. Оновіть список замовлень.'); return }
      const message = problem(e)
      setError(message)
      if (kind!=='issue') return
      if (!(e instanceof PaymentRecorded) && message.includes('Такий самий платіж за це замовлення вже внесено щойно')) {
        setDuplicate(signature)
        setRepeat(false)
        return
      }
      if (e instanceof PaymentRecorded) {
        setBlocked(version)
        // The money is already recorded. Retry only the handover of that exact remaining debt.
        if (debt && e.confirmed) setCreditFor(issueVersion(e.confirmed))
      }
      setApproved('')
      setReceived('0')
      setRevision(n=>n+1)
      await onRefresh().catch(()=>setBlocked(version))
    } finally {
      lock.current=false
      setBusy(false)
      onBusy(false)
    }
  }
  const canChoose = customerId && (available.length>1 || lines.length!==available.length ||
    (access?.sale && available.some(i=>i.qty>1 && Number.isInteger(i.qty))))
  const message = error || rights.error || choice.error || current?.error || invalid ||
    (unsupported ? 'Недостатньо коштів. Виберіть інший спосіб оплати.' : '')
  const label = debt ? (amount ? 'Прийняти й видати' : 'Видати в борг')
    : partial ? (amount ? 'Оплатити й видати частину' : 'Видати частину') : amount ? 'Оплатити й видати' : 'Видати'
  const quantityLabel = choice.active.length === 1
    ? (lines[0]?.qty ?? 0) + ' з ' + choice.active[0].qty + ' шт.'
    : lines.length + ' з ' + choice.active.length + ' поз.'

  return <section data-inline-issue aria-label="Видача" className="mt-3 border-t border-slate-200 bg-white pt-3 text-sm text-slate-900">
    {success ? <p role="status" data-inline-issue-success className="font-semibold text-emerald-800">{success}</p>
    : <fieldset disabled={frozen} className="min-w-0 space-y-2 disabled:opacity-70">
      <div className="flex flex-wrap items-start justify-between gap-2">
        {canChoose && <details data-inline-issue-lines className="min-w-0 flex-auto">
          <summary className="cursor-pointer py-1 font-medium text-blue-800">До видачі {quantityLabel} · змінити</summary>
          {available.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
            <label className="flex min-w-0 flex-1 items-center gap-2">
              <input type="checkbox" className="size-5 shrink-0 accent-emerald-700" data-inline-issue-line={item.id}
                checked={lines.some(i => i.id===item.id)} onChange={e=>changeQty(item.id,e.target.checked ? String(item.qty) : null)}/>
              <span className="break-words">{item.name} · {item.qty} шт.</span>
            </label>
            {access?.sale && lines.some(i => i.id===item.id) && item.qty>1 && Number.isInteger(item.qty) &&
              <input type="number" inputMode="numeric" min={1} max={item.qty} step={1} aria-label={'Видати '+item.name}
                data-inline-issue-qty={item.id} data-scanner-ignore="true" className={field+' w-24'}
                value={selected[item.id] ?? String(item.qty)} onChange={e=>changeQty(item.id,e.target.value)}/>}
          </div>)}
        </details>}
        {partial && plan && <div className="text-slate-700">
          <b>Видаємо на {formatMoney(plan.total)}</b> · у нове замовлення {plan.restCount} поз. на {formatMoney(plan.rest)}
          {plan.surplus > 0 && <div className="text-amber-800">На рахунок клієнта +{formatMoney(plan.surplus)}</div>}
        </div>}
      </div>
      {message && <p data-inline-issue-error role="alert" className="font-medium text-red-800">{message}</p>}
      {retry && <button type="button" className="rounded border px-3 py-2" onClick={()=>void run('refresh')}>Звірити з касою</button>}
      {!message && !plan && !needsShift && <p role="status">Звіряємо з касою…</p>}
      {!retry && !choice.error && plan &&
        <div className="flex flex-wrap items-center justify-between gap-1 font-semibold tabular-nums">
          <span>{partial ? 'За вибране до сплати' : 'До сплати'}</span>
          <span className="text-lg">{formatMoney(due)}</span>
        </div>}
      {!retry && !choice.error && plan && due>0 && customerId && <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="inline-flex items-center gap-2 py-1">
          <input type="checkbox" data-inline-issue-credit className="size-5 accent-amber-500" checked={credit}
            onChange={e=>{resetConfirmations();setReceived('0');setCreditFor(e.target.checked ? version : '')}}/>
          Залишок за видане — у борг
        </label>
        {useDebt && access?.sale && <label>Отримано, грн <input inputMode="decimal" data-inline-issue-amount data-scanner-ignore="true"
          className={field+' w-28'} value={received} onChange={e=>{resetConfirmations();setReceived(e.target.value)}}/></label>}
        {debt>0 && !invalid && <span className="font-medium text-red-800">У борг {formatMoney(debt)} · загалом {formatMoney(after)}</span>}
        {over && <label className="inline-flex items-center gap-2 font-medium text-red-800">
          <input type="checkbox" data-inline-issue-limit checked={!limited} className="size-5 accent-red-700"
            onChange={e=>setApproved(e.target.checked ? signature : '')}/>
          Підтверджую перевищення ліміту {formatMoney(plan.debtLimit!)}
        </label>}
      </div>}
      {repeatWarning && <label className="flex items-center gap-2 font-medium text-amber-900">
        <input type="checkbox" checked={repeat} data-inline-issue-repeat onChange={e=>setRepeat(e.target.checked)}/>
        Підтверджую, що отримано ще один такий самий платіж
      </label>}
      {!retry && !choice.error && needsShift ? <div className="flex flex-wrap items-center gap-2">
        <label>Готівка на початок зміни, грн <input inputMode="decimal" data-inline-issue-cash data-scanner-ignore="true"
          className={field+' w-28'} value={opening} placeholder="0,00" onChange={e=>setOpening(e.target.value)}/></label>
        <button type="button" data-inline-issue-open-shift className={primary} disabled={cash==null} onClick={()=>void run('open')}>Відкрити свою зміну</button>
      </div> : !retry && !choice.error && plan && <div className="flex flex-wrap items-center gap-2">
        {amount>0 && access?.sale && <select aria-label="Спосіб оплати" data-inline-issue-method className={field}
          value={method} onChange={e=>{resetConfirmations();setMethod(e.target.value as InlineMethod)}}>
          <option value="cash">Готівка</option><option value="card">Термінал</option><option value="transfer">Переказ</option>
          {access.account>0 && <option value="account">З рахунку · {formatMoney(access.account)}</option>}
          {!partial && access.bonus>0 && <option value="bonus">Бонуси · {formatMoney(access.bonus)}</option>}
        </select>}
        {missingApproval ? <span className="text-slate-600">Прийом оплати — у касира. Видача без оплати можлива за згодою на борг.</span>
          : <span className="text-slate-600">Без фіскального чека</span>}
        <button type="button" data-inline-issue-confirm className={primary+' grow basis-52'} disabled={!canSubmit} onClick={()=>void run('issue')}>
          {busy ? 'Зачекайте…' : label + (debt && amount>0 ? ' · '+formatMoney(amount) : '')}
        </button>
      </div>}
    </fieldset>}
  </section>
}
