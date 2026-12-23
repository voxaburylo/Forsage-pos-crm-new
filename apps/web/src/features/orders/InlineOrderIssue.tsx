import { useEffect, useRef, useState } from 'react'
import type { EnrichedCustomerOrder } from '@/features/inventory/pickingApi'
import { useAuthStore } from '@/stores/authStore'
import { useWritesToMainPc } from '@/lib/mainPcData'
import { formatMoney } from '@/lib/utils'
import { parseCustomerMoney } from '@/features/customers/customerUi'
import { toast } from '@/components/ui/Toast'
import { settlementAccess } from './orderSettlementText'
import { orderPaidAmount } from './orderMoney'
import { settlementRevision } from './settlementRevision'
import { readOrderResult } from './orderWriteResult'
import { useOrderCashChange } from './useOrderCashChange'
import { issueContents, issueSelection, issueAmounts, issueRemainders, issueCount, changeIssueLine, allowIssueChoice, type IssueSelection } from './inlineIssueModel'
import { inlineAccess, openIssueShift, PaymentRecorded, PaymentUnverified, quoteIssue, submitIssue,
  type DisplayRights, type InlineMethod, type IssueAccess, type IssueActor, type IssueResult } from './inlineIssueApi'

type Props = {
  order:EnrichedCustomerOrder
  localPick?:boolean
  displayRights?:DisplayRights
  selection?:{value:IssueSelection;set:(next:IssueSelection)=>void}
  onRefresh:()=>Promise<void>
  onBusy:(busy:boolean)=>void
  disabled:boolean
  onIssued?:(result:IssueResult)=>void
}
type Quote = Awaited<ReturnType<typeof quoteIssue>>
const issueVersion = (order:EnrichedCustomerOrder) => JSON.stringify([issueContents(order),order.updated_at,orderPaidAmount(order)])
const problem = (e:unknown) => e instanceof Error ? e.message : 'Перевірте зв’язок із головним ПК.'
const primary = 'min-h-11 rounded-lg bg-accent px-4 py-2 text-base font-semibold text-black hover:bg-accent-dark disabled:cursor-not-allowed disabled:opacity-50'
const field = 'min-h-10 max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-amber-500'

export function InlineOrderIssue(props:Props) {
  const user = useAuthStore(s => s.session?.user)
  const role = user?.app_metadata?.role
  const linked = useWritesToMainPc()
  const {order} = props
  if (!user?.id || !role || !settlementAccess(role).access || order.lan_sync ||
    ['completed','archived','canceled','lead','quoted'].includes(order.status)) return null
  return <IssueForm key={[order.id,user.id,role].join(':')} actor={{id:user.id,role}} linked={linked} {...props} />
}

function IssueForm({order,actor,disabled,onBusy,onRefresh,onIssued,selection,linked,displayRights,localPick}:Props & {actor:IssueActor;linked:boolean}) {
  const [local,setLocal] = useState<IssueSelection>({})
  const selected = selection?.value ?? local
  const setSelected = selection?.set ?? setLocal
  const [reviewed,setReviewed] = useState('')
  const [method,setMethod] = useState<InlineMethod>('transfer') // 23.12.2026: за замовлення найчастіше платять переказом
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
  const [recorded,setRecorded] = useState(0)
  const [uncertain,setUncertain] = useState<{paid:number;amount:number}>()
  const lock = useRef(false)

  const customerId = order.customer?.id
  const choice = issueSelection(order,selected)
  const {available,partial,lines} = choice
  const [initialCustomer] = useState(customerId)
  const visible = linked && available.length>0
  const {id,role} = actor
  const {order_issue,order_payments,order_debt} = displayRights ?? {}
  useEffect(() => {
    let cancelled = false
    setRights({})
    if (!visible) return
    const preview = order_issue === undefined ? undefined : {order_issue,order_payments,order_debt}
    inlineAccess({id,role},customerId,preview).then(value => {
      if (!cancelled) setRights({value})
    }).catch(e => { if (!cancelled) setRights({error:problem(e)}) })
    return () => { cancelled=true }
  },[id,role,customerId,revision,visible,order_issue,order_payments,order_debt])

  const access = rights.value
  // An identical refresh must preserve quantities and must not start another till preview.
  const version = issueVersion(order)
  // A scan, another employee's edit or an extra prepayment changes the approved balance.
  const draftKey = JSON.stringify([version,lines])
  const credit = !!creditFor
  useEffect(()=>{setReviewed('');setApproved('');setRepeat(false)},[draftKey])
  const key = JSON.stringify([version,lines,choice.error,access,partial && access?.sale ? false : credit,revision])
  useEffect(() => {
    if (!access || choice.error || (partial && access.sale && !access.shift)) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      quoteIssue(order,choice,access,credit).then(value => {
        if (!cancelled) setQuote({key,value})
      }).catch(e => { if (!cancelled) setQuote({key,error:problem(e)}) })
    },choice.splitQty ? 120 : 0)
    return () => { cancelled = true; window.clearTimeout(timer) }
    // key includes all amounts, identities, status, picked lines, rights and shift.
  },[key])

  const current = quote?.key === key ? quote : undefined
  const plan = current?.value
  const due = plan?.due ?? 0
  const [previous,setPrevious] = useState<{order:EnrichedCustomerOrder;due:number}>()
  const ownPayment = previous && recorded===orderPaidAmount(order) && orderPaidAmount(previous.order)<recorded &&
    issueContents(previous.order)===issueContents(order)
  const changed = previous && plan && !ownPayment &&
    issueVersion(previous.order)!==version ? settlementRevision(previous.order,order,previous.due,due,localPick) : ''
  // Hold the previous payment quote while the till recalculates for the same selection.
  // Changes made by the operator during picking do not need a second confirmation.
  useEffect(()=>{
    if (plan && !changed && !busy) setPrevious({order,due})
  },[plan,changed,busy])
  const needsReview = !!uncertain || !!changed || (credit && creditFor !== draftKey)
  const useDebt = credit && due > 0
  // Відповідь на оплату загубилась, а каса вже показує нове внесення.
  // Поки працівник не звірив рух коштів, не підставляємо минулу суму повторно.
  const paidChanged = !!uncertain && orderPaidAmount(order)>uncertain.paid
  const tender = useDebt && access?.sale ? parseCustomerMoney(paidChanged ? '0' : received) : 0
  const {amount,debt,after,over,error:invalid} = issueAmounts(due,tender,useDebt,plan?.currentDebt ?? 0,plan?.debtLimit ?? null)
  const signature = JSON.stringify([key,method,amount,debt,after,plan?.token,plan?.debtLimit])
  const needsShift = access?.sale && !access.shift && (partial || amount > 0)
  const cash = opening.trim() ? parseCustomerMoney(opening) : 0
  const limited = over && approved !== signature
  const repeatWarning = duplicate === signature
  const missingApproval = !access?.sale && due > 0 && !credit
  const lostSaleRight = credit && access && !access.sale && received!=='0'
  const unsupported = (amount > 0 && ((method === 'account' && amount > (access?.account ?? 0)) ||
    (method === 'bonus' && (partial || amount > (access?.bonus ?? 0)))))
  const frozen = busy || disabled || !!success
  const missingPayment = recorded > orderPaidAmount(order)
  const retry = !!rights.error || !!current?.error || blocked === version || missingPayment
  const change = useOrderCashChange(method==='cash' && access?.sale && !needsShift && !retry && !invalid ? key : null, amount, false)
  const canSubmit = plan && access && !frozen && !retry && !invalid && !change.blocked && !limited && !unsupported && !lostSaleRight &&
    (!needsReview || reviewed===signature) && !choice.error && !needsShift && !missingApproval && (!repeatWarning || repeat)

  function resetConfirmations() {
    setReviewed('')
    setError('')
    setRepeat(false)
    setApproved('')
  }
  function changeQty(lineId:string,value:string|null) {
    resetConfirmations()
    setSelected(changeIssueLine(choice,lineId,value))
  }
  async function verifyResult() {
    const result=await readOrderResult(order)
    if (!result) {
      setBlocked(version)
      setError('Немає підтвердження від каси. Звірте попередню операцію перед повтором.')
    } else if (result.issued) {
      setSuccess(result.message)
      if (onIssued) onIssued({message:result.message})
      else toast.success(result.message)
    } else {
      setBlocked(issueVersion(result.order)===version ? '' : version)
    }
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
        result = await submitIssue({actor,order,choice,plan,access,method:amount ? method : 'cash',credit:useDebt,amount,
          limitConfirmed:approved===signature,repeat:repeatWarning && repeat})
        setSuccess(result.message)
        if (onIssued) onIssued(result)
        else toast.success(result.message)
      }
      if (kind==='refresh') await verifyResult()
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
        setUncertain(undefined)
        setBlocked(version)
        setRecorded(orderPaidAmount(order)+amount)
        // The money is already recorded. Retry only the handover of that exact remaining debt.
        if (debt && e.confirmed) setCreditFor(JSON.stringify([issueVersion(e.confirmed),lines]))
        setReceived('0')
      } else if (e instanceof PaymentUnverified) {
        setUncertain({paid:orderPaidAmount(order),amount})
      }
      setApproved('')
      setReviewed('')
      setRevision(n=>n+1)
      await verifyResult()
      await onRefresh().catch(()=>setBlocked(version))
    } finally {
      lock.current=false
      setBusy(false)
      onBusy(false)
    }
  }
  if (!visible) return null
  if (initialCustomer!==customerId) return <p role="alert" className="text-red-800">Змінився клієнт. Відкрийте замовлення заново та звірте оплату.</p>
  const canChoose = !selection && customerId && allowIssueChoice(choice,!!access?.sale)
  const message = (changed ? 'Дані змінилися. '+changed : error) || rights.error || choice.error || current?.error || invalid ||
    (missingPayment ? 'Очікуємо підтвердження попередньої оплати від каси. Не приймайте гроші повторно.' : '') ||
    (lostSaleRight ? 'Змінилися права на оплату. Звірте з касиром введені '+received+' грн.' : '') ||
    (unsupported ? 'Недостатньо коштів. Виберіть інший спосіб оплати.' : '')
  const label = debt ? 'Видати в борг' : partial ? 'Видати частину' : 'Видати'
  const quantityLabel = issueCount(choice)

  const notes = selection ? {} : issueRemainders(choice)
  const paymentLabel = invalid ? 'Перевірте суму'
    : missingApproval ? 'До сплати '+formatMoney(due)
    : debt && amount ? 'Прийняти '+formatMoney(amount)+' і видати'
    : amount ? 'Прийняти '+formatMoney(amount)+(partial?' і видати частину':' і видати')
    : label+' · '+(debt ? formatMoney(debt) : 'оплачено '+formatMoney(plan?.total ?? 0))

  return <section data-inline-issue aria-label="Видача" className="bg-white pt-2 text-sm text-slate-900">
    {success ? <p role="status" data-inline-issue-success className="font-semibold text-emerald-800">{success}</p>
    : <fieldset disabled={frozen} className="min-w-0 space-y-2 disabled:opacity-70">
      <div className="flex flex-wrap items-start justify-between gap-2 empty:hidden">
        {canChoose && <details data-inline-issue-lines className="min-w-0 flex-auto">
          <summary className="min-h-10 cursor-pointer py-2 font-medium text-blue-800">До видачі {quantityLabel} · змінити</summary>
          {available.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
            <label className="flex min-h-10 min-w-0 flex-1 items-center gap-2">
              <input type="checkbox" className="size-5 shrink-0 accent-emerald-700" data-inline-issue-line={item.id}
                checked={lines.some(i => i.id===item.id)} onChange={e=>changeQty(item.id,e.target.checked ? String(item.qty) : null)}/>
              <span className="[overflow-wrap:anywhere]">{item.name} · замовлено {item.qty}{item.item_type!=='service' && ' шт.'}</span>
            </label>
            {access?.sale && lines.some(i => i.id===item.id) && item.qty>1 && Number.isInteger(item.qty) &&
              <input type="number" inputMode="numeric" min={1} max={item.qty} step={1} aria-label={'Видати '+item.name}
                data-inline-issue-qty={item.id} data-scanner-ignore="true" className={field+' w-24'}
                value={selected[item.id] ?? String(item.qty)} onChange={e=>changeQty(item.id,e.target.value)}/>}
          </div>)}
        </details>}
        {available.filter(i=>notes[i.id] && (available.length-lines.length<=1 || lines.some(l=>l.id===i.id))).map(i=><p key={i.id} data-inline-issue-rest
          className="basis-full font-medium text-blue-900 [overflow-wrap:anywhere]">{i.name} · {notes[i.id]}</p>)}
        {!selection && available.length-lines.length>1 && <p className="text-blue-900">Відкладено з готових · {available.length-lines.length} поз.</p>}
        {partial && plan && <div className="grid basis-full gap-2 tabular-nums text-slate-700">
          <div className="flex flex-wrap justify-between gap-x-1"><span>У нове замовлення</span><span>{formatMoney(plan.rest)}</span></div>
          {plan.total!==due && <div className="flex flex-wrap justify-between gap-x-1"><span>Видаємо на</span><b className="text-slate-900">{formatMoney(plan.total)}</b></div>}
          {plan.surplus > 0 && <div className="text-amber-800">На рахунок клієнта +{formatMoney(plan.surplus)}</div>}
        </div>}
      </div>
      {message && <p data-inline-issue-error role="alert" className={changed ? 'break-words rounded-lg bg-amber-50 p-2 font-medium text-amber-950' : 'break-words font-medium text-red-800'}>{message}</p>}
      {(retry || (!!debt && plan?.debtLimit == null)) && <button type="button" className="rounded border px-3 py-2" onClick={()=>void run('refresh')}>Звірити з касою</button>}
      {!message && !plan && !needsShift && <p role="status">Звіряємо з касою…</p>}
      {!retry && !choice.error && plan &&
        <div className="flex flex-wrap items-center justify-between gap-1 font-semibold tabular-nums">
          <span>{partial && !selection ? 'За вибране до сплати' : 'До сплати'}</span>
          <span className="text-lg">{formatMoney(due)}</span>
        </div>}
      {!retry && !choice.error && plan && access?.sale && !needsShift && due>0 && <div className="flex flex-wrap items-center gap-2">
        {amount>0 && <select aria-label="Спосіб оплати" data-inline-issue-method className={field+' min-w-0 flex-1 basis-28'}
          value={method} onChange={e=>{resetConfirmations();setMethod(e.target.value as InlineMethod)}}>
          <option value="transfer">Переказ</option><option value="cash">Готівка</option><option value="card">Термінал</option>
          {(access.account>0 || method==='account') && <option value="account">З рахунку · {formatMoney(access.account)}</option>}
          {((!partial && access.bonus>0) || method==='bonus') && <option value="bonus" disabled={partial}>Бонуси · {partial ? 'лише повна видача' : formatMoney(access.bonus)}</option>}
        </select>}
        {useDebt && <label className="flex min-h-11 min-w-44 flex-1 items-center justify-between gap-2 whitespace-nowrap rounded-lg border border-slate-300 pl-3 text-slate-600 focus-within:border-amber-500">Зараз, ₴ <input aria-label="Сума зараз" inputMode="decimal" data-inline-issue-amount data-scanner-ignore="true"
          className="min-h-10 w-20 min-w-0 flex-1 rounded-lg bg-white px-2 text-right text-base font-semibold text-slate-900 outline-none" value={paidChanged ? '0' : received} onChange={e=>{
            resetConfirmations()
            if (paidChanged && uncertain) setUncertain({...uncertain,paid:orderPaidAmount(order)})
            setReceived(e.target.value)
          }}/></label>}
      </div>}
      {change.field}
      {!retry && !choice.error && plan && due>0 && customerId && <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <label className="inline-flex min-h-10 items-center gap-2 font-medium">
          <input type="checkbox" data-inline-issue-credit className="size-5 accent-slate-700" checked={credit}
            onChange={e=>{resetConfirmations();setReceived('0');setCreditFor(e.target.checked ? draftKey : '')}}/>
          Залишок у борг
        </label>
        {debt>0 && !invalid && <span data-inline-issue-debt className="font-semibold text-red-800">{formatMoney(debt)}{after!==debt && <> · загалом {formatMoney(after)}</>}</span>}
        {over && <label className="inline-flex items-center gap-2 font-medium text-red-800">
          <input type="checkbox" data-inline-issue-limit checked={!limited} className="size-5 accent-red-700"
            onChange={e=>setApproved(e.target.checked ? signature : '')}/>
          Підтверджую перевищення ліміту {formatMoney(plan.debtLimit!)}
        </label>}
      </div>}
      {needsReview && plan && !retry && !invalid && <label className="flex items-center gap-2 rounded-lg bg-amber-50 p-2 font-medium text-amber-950">
        <input type="checkbox" className="size-5 shrink-0 accent-slate-700" data-inline-issue-review checked={reviewed===signature}
          onChange={e=>setReviewed(e.target.checked ? signature : '')}/>
        <span>{uncertain ? <>Перевірте платіж {formatMoney(uncertain.amount)}. За даними каси вже внесено {formatMoney(orderPaidAmount(order))}. </> : changed ? '' : 'Замовлення змінилося. '}
          Звірено суму й товари{debt>0 && <> · зараз {formatMoney(amount)} · у борг {formatMoney(debt)}</>}
          {!useDebt && received!=='0' && <> · введені {received} грн не списуємо</>}</span>
      </label>}
      {repeatWarning && <label className="flex items-center gap-2 font-medium text-amber-900">
        <input type="checkbox" checked={repeat} data-inline-issue-repeat onChange={e=>setRepeat(e.target.checked)}/>
        Підтверджую, що отримано ще один такий самий платіж
      </label>}
      {!retry && !choice.error && needsShift ? <div className="flex flex-wrap items-center gap-2">
        <label>Готівка на початок зміни, грн <input inputMode="decimal" data-inline-issue-cash data-scanner-ignore="true"
          className={field+' w-28'} value={opening} placeholder="0,00" onChange={e=>setOpening(e.target.value)}/></label>
        <button type="button" data-inline-issue-open-shift className={primary} disabled={cash==null} onClick={()=>void run('open')}>Відкрити свою зміну</button>
      </div> : !retry && !choice.error && plan && <div className="flex flex-wrap items-center gap-2">
        {missingApproval ? <span className="text-slate-600">Оплату приймає касир. Без оплати потрібна згода на борг.</span>
          : <span className="text-slate-600">Без фіскального чека</span>}
        <button type="button" data-inline-issue-confirm className={primary+' w-full min-h-12'} disabled={!canSubmit} onClick={()=>void run('issue')}>
          {busy ? 'Зачекайте…' : paymentLabel}
        </button>
      </div>}
    </fieldset>}
  </section>
}
