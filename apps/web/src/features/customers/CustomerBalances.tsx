import type { Customer } from '@/types/customer'
import { formatMoney } from '@/lib/utils'

export function CustomerBalances({ customer, deposit }: { customer: Customer; deposit?: number | null }) {
  const values = [
    { label: 'Клієнт винен магазину', value: customer.debt_balance, color: 'text-red-700', hint: 'Борг за неоплачені покупки.' },
    { label: 'Кошти клієнта', value: deposit ?? customer.deposit_balance, color: 'text-emerald-700', hint: 'Кошти на рахунку клієнта без бонусів і передоплат за замовлення.' },
    { label: 'Бонуси', value: customer.bonus_balance, color: 'text-amber-700', hint: 'Окремий бонусний баланс.' },
  ]
  return <div className="min-w-0 flex-1" data-customer-balances>
    <dl className="grid grid-cols-3 items-end divide-x divide-gray-200">
      {values.map(item => <div key={item.label} title={item.hint} className="min-w-0 px-2 first:pl-0 last:pr-0 sm:px-4">
        <dt className="text-xs font-medium leading-tight text-slate-600">{item.label}</dt>
        <dd className={'mt-1 text-sm font-bold tabular-nums [overflow-wrap:anywhere] sm:text-lg ' + (item.value ? item.color : 'text-slate-600')}>
          {item.value == null ? 'Не завантажено' : formatMoney(item.value)}
        </dd>
      </div>)}
    </dl>
    <p className="sr-only">Передоплати показані в замовленнях. Борг, кошти та бонуси не взаємозаліковуються автоматично.</p>
  </div>
}
