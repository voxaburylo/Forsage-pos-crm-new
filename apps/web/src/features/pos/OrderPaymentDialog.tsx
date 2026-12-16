import { useId, type ReactNode } from 'react'
import { formatMoney } from '@/lib/utils'
import { useOrderCashChange } from '@/features/orders/useOrderCashChange'

export const orderPaymentMethods = { cash: 'Готівка', card: 'Термінал', transfer: 'Переказ', account: 'З рахунку', bonus: 'Бонуси' }
type Method = keyof typeof orderPaymentMethods
type Props = {
  number: number | string; name: string; total: number; paid: number; due: number; breakdown: ReactNode
  full: boolean; amount: string; amountCents: number; unpriced: boolean; setAmount: (value: string) => void
  method: Method; setMethod: (value: Method) => void; account: number; bonus: number
  fiscalAvailable: boolean; fiscal: boolean; setFiscal: (value: boolean) => void
  canIssue: boolean; issue: boolean; setIssue: (value: boolean) => void; shelf: boolean; missingProducts?: number
  error: string; invalid: boolean; saving: boolean; cancel: () => void; submit: () => void
}

export function OrderPaymentDialog(p: Props) {
  const field = useId()
  const issue = p.full && p.canIssue && p.issue
  const title = !p.full ? 'Передоплата' : issue ? 'Оплата й видача' : 'Лише оплата'
  const validAmount = !p.invalid && p.amountCents > 0 && (!p.issue || issue)
  const change = useOrderCashChange(p.method === 'cash' && validAmount ? JSON.stringify([p.number, p.full, p.due, p.paid]) : null, p.amountCents)
  const accept = !p.full ? 'Внести передоплату' : issue ? 'Оплатити і видати товар' : p.missingProducts ? 'Прийняти без видачі' : 'Прийняти оплату'
  const available = (Object.keys(orderPaymentMethods) as Method[]).filter(key =>
    key === 'account' ? p.account > 0 : key === 'bonus' ? p.bonus > 0 : true)
  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-2">
    <section role="dialog" aria-modal="true" aria-labelledby={field + '-title'}
      className="flex max-h-[96dvh] w-full max-w-lg flex-col rounded-2xl border border-gray-600 bg-gray-800 text-white shadow-xl">
      <div className="min-h-0 overflow-y-auto overscroll-contain p-4">
        <h3 id={field + '-title'} className="text-lg font-bold">{title} · №{p.number}</h3>
        <p className="break-words text-base text-gray-200">{p.name}</p>
        <div className="my-3 rounded-xl bg-gray-900 p-3 text-sm text-gray-200">
          {p.breakdown}
          <div className="flex flex-wrap justify-between gap-1">Сума замовлення <b>{p.unpriced?'Ще не визначена':formatMoney(p.total)}</b></div>
          <div className="flex flex-wrap justify-between gap-1 text-emerald-300">Вже сплачено <b>{formatMoney(p.paid)}</b></div>
          {!p.unpriced && <div className="mt-1 flex flex-wrap justify-between gap-1 text-lg font-bold text-yellow-300">До сплати <span>{formatMoney(p.due)}</span></div>}
        </div>
        <fieldset disabled={p.saving} className="min-w-0 space-y-3">
          {!p.full && <div>
            <label htmlFor={field} className="mb-1 block font-medium">Сума передоплати, грн</label>
            <input autoFocus id={field} type="number" min="0.01" step="0.01" inputMode="decimal"
              value={p.amount} onChange={e => p.setAmount(e.target.value)} data-scanner-ignore="true"
              aria-invalid={!!p.error} aria-describedby={p.error ? field + '-error' : undefined}
              className="w-full rounded-xl border-2 border-gray-500 bg-white px-3 py-2 text-2xl font-bold text-gray-900 focus:border-yellow-400 focus:outline-none" />
            {p.invalid && <p id={field + '-error'} role="alert" className="mt-1 text-sm font-semibold text-red-200">{p.error}</p>}
            {validAmount && !p.unpriced && <p data-deposit-balance role="status" className="mt-2 flex flex-wrap justify-between gap-1 text-sm text-gray-100">
              Після передоплати залишиться <b>{formatMoney(p.due-p.amountCents)}</b>
            </p>}
          </div>}
          <div className="grid grid-cols-3 gap-2">
            {available.map(key => <button key={key} type="button" aria-pressed={p.method === key}
              onClick={() => p.setMethod(key)}
              className={`min-h-11 rounded-lg border px-1 py-2 text-sm font-semibold ${p.method === key
                ? 'border-yellow-400 bg-yellow-400 text-gray-950' : 'border-gray-500 bg-gray-900 text-gray-100 hover:bg-gray-700'}
                ${key === 'account' || key === 'bonus' ? 'col-span-3' : ''}`}>
              {orderPaymentMethods[key]}{key === 'account' ? ' · ' + formatMoney(p.account) : key === 'bonus' ? ' · ' + formatMoney(p.bonus) : ''}
            </button>)}
          </div>
          {change.field}
          {p.fiscalAvailable
            ? <label className="flex items-center gap-2"><input type="checkbox" checked={p.fiscal} onChange={e => p.setFiscal(e.target.checked)} />Фіскальний чек (ПРРО)</label>
            : <p className="text-sm text-amber-200">Локальна каса · без фіскального чека</p>}
        </fieldset>
      </div>
      <footer className="shrink-0 space-y-2 border-t border-gray-600 p-3">
        {p.error && (!p.invalid || p.full) && <p id={field + '-error'} role="alert" className="max-h-[14dvh] overflow-auto break-words text-sm font-semibold text-red-200">{p.error}</p>}
        {p.canIssue && <label className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
          <input className="size-5 shrink-0 accent-emerald-500" type="checkbox" disabled={p.saving}
            checked={issue} onChange={e => p.setIssue(e.target.checked)} />
          {p.shelf ? 'Взято з полиці, кількість перевірено — видати після оплати' : 'Оплатити і одразу видати товар'}
        </label>}
        {!issue && (p.missingProducts && p.full
          ? <p role="status" className="text-sm font-medium text-amber-200" data-without-issue>Без картки товару · {p.missingProducts} поз. Для видачі пов’яжіть товар у замовленні.</p>
          : <p className="text-sm text-gray-200" data-without-issue>Без видачі товару · замовлення залишиться відкритим</p>)}
        <div className="flex gap-2">
          <button type="button" disabled={p.saving} onClick={p.cancel} className="rounded-lg bg-gray-700 px-3 py-3 text-sm">Скасувати</button>
          <button type="button" data-confirm-order-payment disabled={p.saving || !validAmount || change.blocked} onClick={p.submit}
            className="min-h-12 min-w-0 flex-1 rounded-lg bg-accent px-2 py-2 font-semibold text-black hover:bg-accent-dark disabled:opacity-50">
            {p.saving ? 'Обробка…' : <>{accept}{validAmount && <> · <span className="inline-block">{formatMoney(p.amountCents)}</span></>}</>}
          </button>
        </div>
      </footer>
    </section>
  </div>
}
