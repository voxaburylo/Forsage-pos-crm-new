import { useEffect, useRef, useState } from 'react'
import { Button, Modal } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { desktopBridge } from '@/lib/desktopBridge'
import { formatMoney } from '@/lib/utils'
import { parseMoneyInput } from '@/lib/parseMoneyInput'
import { useAuthStore } from '@/stores/authStore'
import { usePOSStore } from '@/stores/posStore'
import { posCustomerMoneyApi } from '@/features/pos/posCustomerMoneyApi'
import { useOrderCashChange } from '@/features/orders/useOrderCashChange'
import { DebtPaymentMethods, type DebtMethod } from './DebtPaymentMethods'
import { DebtPayFooter, DebtPayLabel } from './DebtPayFooter'
import { changedDebt, debtEntry, maxDebt, type DebtSelection } from './debtModel'

type Props = DebtSelection & { onClose: () => void; onSaved: (id: string, balance: number) => void }
const inputClass = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-slate-500 focus:outline-none focus:ring-1 focus:ring-slate-400'
const amountClass = inputClass + ' h-11 font-semibold tabular-nums'
const buttonClass = 'min-h-11 md:min-h-9 !py-1.5 !px-3'
const confirmClass = buttonClass + ' border border-slate-300 bg-slate-100 text-slate-950 hover:bg-slate-200'
const failed = 'Не вдалося звірити операцію з касою. Перевірте історію боргу, перш ніж повторювати оплату.'

export function DebtEditor({ customer: c, action, match, onSaved, onClose }: Props) {
  const [actor] = useState(() => useAuthStore.getState().session?.user.id)
  const adding = action === 'add'
  const editing = action !== 'pay'
  const original = c.debt_balance
  const originalText = (original / 100).toLocaleString('uk-UA', {minimumFractionDigits: 2, maximumFractionDigits: 2})
  const [amount,setAmount] = useState(adding ? '' : originalText)
  const [method,setMethod] = useState<DebtMethod>('cash')
  const [reason,setReason] = useState('')
  const [opening,setOpening] = useState('')
  const [shift,setShift] = useState<string | null>()
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [review,setReview] = useState(false)
  const [attempt,setAttempt] = useState(0)
  const [ready,setReady] = useState(false)
  const lock = useRef(false)
  const field = useRef<HTMLInputElement>(null)
  const entry = debtEntry(action, original, amount, reason)
  const openingCash = parseMoneyInput(opening || '0')
  const needsShift = !editing && shift === null
  const change = useOrderCashChange(!editing && method === 'cash' ? c.id : null, entry.cents ?? 0, false, busy)
  const valid = ready && !busy && !entry.error && !needsShift && !change.blocked

  useEffect(() => {
    let live = true
    async function prepare() {
      setReady(false)
      const pc = desktopBridge()
      if (!actor || !pc?.pos?.getCustomer || useAuthStore.getState().session?.user.id!==actor) throw Error('Потрібен зв’язок із головним ПК.')
      const [row, myShift] = await Promise.all([
        pc.pos.getCustomer(c.id), editing ? null : pc.pos.getOpenShift(actor),
      ])
      if (!live) return
      if (row?.id !== c.id || row.debt_balance !== original) throw Error(changedDebt)
      if (myShift && (!myShift.id || myShift.cashier_id !== actor || myShift.status !== 'open')) throw Error('Не вдалося підтвердити вашу зміну.')
      setShift(myShift?.id ?? null)
      setReady(true)
    }
    void prepare().catch(e => { if (live) setError(e instanceof Error ? e.message : failed) })
    return () => {live = false}
  },[actor,c.id,original,editing,attempt])
  useEffect(() => {
    if (ready && !needsShift && !review) { field.current?.focus(); field.current?.select() }
  },[ready,needsShift,review])

  async function apply() {
    if (lock.current || !actor || !ready || useAuthStore.getState().session?.user.id !== actor) return
    if (needsShift && (openingCash == null || openingCash > maxDebt)) return
    if (!needsShift && (!valid || entry.balance == null || entry.cents == null)) return
    if (editing && !review) { setReview(true);return }
    lock.current = true
    setError('')
    setBusy(true)
    try {
      if (needsShift) {
        const pc = desktopBridge()
        if (!pc?.pos?.openShift || openingCash == null) throw Error('Немає зв’язку з касою.')
        await pc.pos.openShift({cashier_id:actor,opening_cash:openingCash})
        window.dispatchEvent(new Event('forsage:desktop-sync-requested'))
        setReady(false)
        setAttempt(n=>n+1)
        return
      }
      if (entry.balance == null || entry.cents == null || (!editing && !shift)) return
      const result = editing
        ? await posCustomerMoneyApi.adjustDebt(c.id,{expected_debt:original,debt_balance:entry.balance,reason:reason.trim()})
        : await posCustomerMoneyApi.payDebt(c.id,{expected_debt:original,amount:entry.cents,method,shift_id:shift})
      const row = result.data as {id:string;debt_balance:number} | null
      if (row?.id !== c.id || row.debt_balance !== entry.balance) throw Error(failed)
      const receipt = usePOSStore.getState()
      if (receipt.customer?.id === c.id) receipt.setCustomer({...receipt.customer,debtBalance:row.debt_balance})
      toast.success((adding ? 'Борг додано. ' : editing ? 'Борг скориговано. ' : 'Отримано '+formatMoney(entry.cents)+'. ') +
        (row.debt_balance ? 'Залишок '+formatMoney(row.debt_balance) : 'Борг закрито.'))
      onSaved(c.id,row.debt_balance)
    } catch (e) {
      setReady(false)
      setReview(false)
      const message = e instanceof Error ? e.message : ''
      setError(message.includes('Локальну команду не знайдено') ? 'Оновіть програму на головному ПК.' : message || failed)
    } finally { lock.current=false; setBusy(false) }
  }
  const close = () => { if (!lock.current) onClose() }
  return <Modal open onClose={close} title={adding?'Додати борг':editing?'Коригування боргу':'Погашення боргу'}>
    <div className="space-y-4 text-sm text-slate-900" data-debt-dialog={action}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 [overflow-wrap:anywhere]"><strong data-paying-client className="text-base font-semibold">{c.full_name || 'Без імені'}</strong><div className="text-sm text-slate-600">{c.phone}</div>
          {match && <div className="text-sm text-slate-600">{match}</div>}
        </div>
        <div className="text-base font-semibold tabular-nums text-red-900">Борг {formatMoney(original)}</div>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
      {!ready && !error && <p role="status">Звіряємо з касою…</p>}
      {ready && needsShift && <label className="block">Відкрийте свою зміну. Готівка на початок, грн
        <input className={amountClass} value={opening} inputMode="decimal" placeholder="0,00" onChange={e=>setOpening(e.target.value)} disabled={busy}/>
        {(openingCash == null || openingCash>maxDebt) && <span className="text-sm text-red-700">Вкажіть коректну суму.</span>}
      </label>}
      {ready && !needsShift && <fieldset disabled={busy} className="min-w-0 space-y-3">
        {!review && <label className="block font-medium">{adding ? 'Додати до боргу, грн' : editing ? 'Новий залишок боргу, грн' : 'Сума погашення, грн'}
          <input ref={field} value={amount} onFocus={e=>e.target.select()} inputMode="decimal" data-scanner-ignore="true" className={amountClass}
            onChange={e=>setAmount(e.target.value)} />
        </label>}
        {editing ? <>
          {!review ? <label className="block">{adding ? 'За що виник борг' : 'Причина коригування'}
            <textarea className={inputClass} rows={2} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)} />
          </label> : <p className="whitespace-pre-wrap break-words">{adding && <strong className="block">Додати {formatMoney(entry.cents ?? 0)}</strong>}{reason}</p>}
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">Гроші в касу не надходять. Сума й причина залишаться в історії боргу.</p>
        </> : <>
          <DebtPaymentMethods method={method} onChange={setMethod}/>
          {change.field}
        </>}
        {entry.error && (!adding || amount || reason) && (!editing || amount !== originalText || reason) && <p role="alert" className="text-sm text-red-700">{entry.error}</p>}
        {editing && entry.balance != null && <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{adding?'Новий борг':'Після коригування'}</span>
          <strong className={'text-base font-semibold tabular-nums '+(entry.balance?'text-slate-900':'text-emerald-700')}>{formatMoney(entry.balance)}</strong>
        </div>}
      </fieldset>}
      <DebtPayFooter active={!editing && ready && !needsShift} customer={c.full_name || c.phone || 'Без імені'} remaining={entry.balance}>
      <div className="flex flex-wrap justify-end gap-2">
        <Button className={buttonClass} variant="secondary" disabled={busy} onClick={()=>review?setReview(false):close()}>{review?'Назад':'Скасувати'}</Button>
        {!ready && error && <Button className={confirmClass} onClick={()=>{setError('');setAttempt(n=>n+1)}}>Звірити з касою</Button>}
        {ready && <Button className={editing ? confirmClass : buttonClass + ' min-w-0 !whitespace-normal'} loading={busy} disabled={needsShift ? openingCash==null || openingCash>maxDebt : !valid}
          data-confirm-debt={!editing && !needsShift ? true : undefined}
          onClick={event=>{ if (event.detail < 2) void apply() }}>
          {needsShift?'Відкрити зміну':editing ? (review?(adding?'Підтвердити борг':'Підтвердити коригування'):'Перевірити зміни') :
            <DebtPayLabel amount={entry.cents}/>}
        </Button>}
      </div>
      </DebtPayFooter>
    </div>
  </Modal>
}
