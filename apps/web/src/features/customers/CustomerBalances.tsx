import type { Customer } from '@/types/customer'
import { formatMoney } from '@/lib/utils'
import { customerDiscountPct } from './customerDiscount'

export function CustomerBalances({ customer, deposit, onDebt, onDeposit, onBonus }: {
  customer: Customer; deposit?: number | null; onDebt?: () => void; onDeposit?: () => void; onBonus?: () => void
}) {
  const values = [
    { label: 'Клієнт винен магазину', value: customer.debt_balance, color: 'text-red-700', hint: 'Борг за неоплачені покупки.', open: onDebt },
    { label: 'Кошти клієнта', value: deposit === undefined ? customer.deposit_balance : deposit, color: 'text-emerald-700', hint: 'Кошти на рахунку клієнта без бонусів і передоплат за замовлення.', open: onDeposit },
    { label: 'Бонуси', value: customer.bonus_balance, color: 'text-amber-700', hint: 'Окремий бонусний баланс.', open: onBonus },
  ]
  const bonus = customer.loyalty_mode === 'cashback'
  const rate = bonus ? customer.discount_pct ?? 0 : customerDiscountPct(customer)
  return <div className="min-w-0 flex-1" data-customer-balances>
    <dl className="grid grid-cols-3 items-end divide-x divide-gray-200">
      {values.map(item => <div key={item.label} title={item.hint} className="min-w-0 px-2 first:pl-0 last:pr-0 sm:px-4">
        <dt className="text-sm font-medium leading-tight text-slate-700">{item.label}</dt>
        <dd className={'mt-1 text-sm font-bold tabular-nums [overflow-wrap:anywhere] sm:text-lg ' + (item.value ? item.color : 'text-slate-600')}>
          {item.value == null ? 'Не завантажено' : item.open
            ? <button type="button" className="text-left underline decoration-dotted underline-offset-4" onClick={item.open}
                aria-label={'Історія · ' + item.label + ' · ' + formatMoney(item.value)}>{formatMoney(item.value)}</button>
            : formatMoney(item.value)}
        </dd>
      </div>)}
    </dl>
    <p data-current-rate className="mt-2 break-words text-sm text-slate-700">
      {bonus ? 'Нарахування бонусів' : 'Знижка в касі'} <b className="text-base text-slate-900">{String(rate).replace('.', ',')}%</b>
      {bonus ? ' · без знижки' : customer.price_tier && ' · ' + customer.price_tier.name}
    </p>
    <p className="sr-only">Передоплати показані в замовленнях. Борг, кошти та бонуси не взаємозаліковуються автоматично.</p>
  </div>
}
